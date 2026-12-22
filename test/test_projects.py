"""账户、版本管理和旧库升级测试。所有写入都使用独立的临时数据库。"""
import sqlite3
import uuid
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient
from backend import app as api
from start import backup


class ProjectTests(unittest.TestCase):
    def setUp(self):
        path = Path(__file__).resolve().parent / ('qa-' + uuid.uuid4().hex + '.sqlite3')
        self.addCleanup(path.unlink, missing_ok=True)
        db = patch.object(api, 'DB_PATH', path)
        db.start()
        self.addCleanup(db.stop)
        self.client = self.enter_client()
        self.auth = self.account('account_a')
        self.payload = {'name': '瑶湖校区', 'data': {'schemaVersion': 5, 'note': '模拟输入'}}

    def enter_client(self):
        client = TestClient(api.app)
        client.__enter__()
        self.addCleanup(client.__exit__, None, None, None)
        return client

    def account(self, name, action='register', password='only-for-local-tests'):
        response = self.client.post('/api/auth/'+action, json={'username': name, 'password': password})
        self.assertIn(response.status_code, (200, 201), response.text)
        return {'Authorization': 'Bearer '+response.json()['token']}

    def create(self):
        response = self.client.post('/api/projects', headers=self.auth, json=self.payload)
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()['revision'], 1)
        return '/api/projects/'+response.json()['id']

    def test_web_files(self):
        page = self.client.get('/')
        self.assertEqual(page.status_code, 200)
        self.assertIn('data-api="same-origin"', page.text)
        for asset in api.WEB_FILES:
            self.assertEqual(self.client.get('/'+asset).status_code, 200)
        for private in ('/backend/app.py', '/backend/data/campusbee.sqlite3', '/.env', '/test/test_projects.py'):
            self.assertEqual(self.client.get(private).status_code, 404)

    def test_auth(self):
        second = self.account('account_a', 'login')
        self.assertEqual(self.client.get('/api/projects').status_code, 401)
        self.assertEqual(self.client.post('/api/auth/logout-others', headers=self.auth).json()['revoked'], 1)
        self.assertEqual(self.client.get('/api/auth/me', headers=second).status_code, 401)
        again = self.account('account_a', 'login')
        password = {'currentPassword': 'unrelated-test-value', 'newPassword': 'new-test-password'}
        self.assertEqual(self.client.post('/api/auth/password', json=password, headers=self.auth).status_code, 403)
        password['currentPassword'] = 'only-for-local-tests'
        token = self.client.post('/api/auth/password', json=password, headers=self.auth).json()['token']
        for h in (again,self.auth):
            self.assertEqual(self.client.get('/api/auth/me', headers=h).status_code, 401)
        self.assertEqual(self.client.get('/api/auth/me', headers={'Authorization':'Bearer '+token}).status_code,200)
        self.account('account_a', 'login', password['newPassword'])

    def test_session_lifetime(self):
        with api.database() as conn:
            conn.execute("UPDATE sessions SET expires_at='2000-01-01T00:00:00+00:00'")
        self.assertEqual(self.client.get('/api/auth/me', headers=self.auth).status_code,401)
        h = self.account('account_a','login')
        self.assertEqual(self.client.post('/api/auth/logout',headers=h).status_code,200)
        self.assertEqual(self.client.get('/api/projects',headers=h).status_code,401)

    def test_owner_and_recycle(self):
        url = self.create()
        other = self.account('account_b')
        self.assertEqual(self.client.get('/api/projects', headers=other).json(), [])
        self.assertEqual(self.client.get(url, headers=other).status_code, 404)
        update = dict(self.payload, revision=1, name='规划 A')
        self.assertEqual(self.client.put(url, headers=other, json=update).status_code, 404)
        self.assertEqual(self.client.put(url, headers=self.auth, json=update).status_code, 200)
        for suffix in ('/versions','/versions/1'):
            self.assertEqual(self.client.get(url+suffix,headers=other).status_code,404)
        self.assertEqual(self.client.delete(url+'?revision=2',headers=other).status_code,404)
        self.assertEqual(self.client.delete(url+'?revision=2',headers=self.auth).status_code,200)
        self.assertEqual(self.client.get(url,headers=self.auth).status_code,404)
        self.assertEqual(self.client.get('/api/projects',headers=self.auth).json(),[])
        self.assertEqual(self.client.get('/api/projects?trash=true',headers=other).json(),[])
        trash = self.client.get('/api/projects?trash=true',headers=self.auth).json()
        self.assertEqual(trash[0]['revision'], 3)
        self.assertEqual(self.client.post(url+'/restore?revision=3',headers=other).status_code,404)
        self.assertEqual(self.client.post(url+'/restore?revision=3',headers=self.auth).status_code,200)
        restored = self.client.get(url,headers=self.auth).json()
        self.assertEqual(restored['revision'],4)
        self.assertEqual(restored['data'], self.payload['data'])
        self.assertEqual(self.client.get(url+'/versions/1',headers=self.auth).json()['name'],self.payload['name'])

    def test_two_devices_and_history(self):
        url = self.create()
        laptop = self.auth
        phone = self.account('account_a','login')
        same = dict(self.payload, revision=1)
        self.assertEqual(self.client.put(url,headers=phone,json=same).json()['revision'],1)
        update = dict(same, data={'note':'学校北区'})
        self.assertEqual(self.client.put(url,headers=laptop,json=update).json()['revision'],2)
        self.assertEqual(self.client.put(url,headers=phone,json=same).status_code,409)
        self.assertEqual(self.client.put(url,headers=phone,json=self.payload).status_code,428)
        self.assertEqual(self.client.delete(url+'?revision=1',headers=phone).status_code,409)
        self.assertEqual(self.client.get(url,headers=phone).json()['data'],update['data'])
        self.assertEqual(self.client.get(url+'/versions/1',headers=laptop).json()['data'],self.payload['data'])
        for rev in range(2,14):
            data = dict(self.payload, revision=rev, name='方案'+str(rev))
            self.assertEqual(self.client.put(url,json=data,headers=laptop).json()['revision'],rev+1)
        old = self.client.get(url+'/versions',headers=laptop).json()
        self.assertEqual([v['revision'] for v in old],list(range(13,3,-1)))

    def test_checks(self):
        for name,data,code in [('  ',{},422),('A',{'s':'汉'*670000},413)]:
            response = self.client.post('/api/projects',json={'name':name,'data':data},headers=self.auth)
            self.assertEqual(response.status_code,code)
        self.assertEqual(self.client.get('/api/projects',headers=self.auth).json(),[])

    def test_backup_and_restart(self):
        url = self.create()
        copy = backup(api.DB_PATH)
        self.addCleanup(copy.unlink, missing_ok=True)
        self.assertNotEqual(copy, api.DB_PATH)
        self.assertEqual(self.client.delete(url+'?revision=1',headers=self.auth).status_code,200)
        with patch.object(api, 'DB_PATH', copy):
            api.init_db()
            self.assertEqual(self.client.get(url,headers=self.auth).json()['data'],self.payload['data'])
        self.assertEqual(self.client.get(url,headers=self.auth).status_code,404)

    def test_login_limit(self):
        form = dict(username='account_a', password='other-test-input')
        for _ in range(8):
            self.assertEqual(self.client.post('/api/auth/login',json=form).status_code,401)
        self.assertEqual(self.client.post('/api/auth/login',json=form).status_code,429)
        self.assertEqual(self.client.get('/api/auth/me',headers=self.auth).status_code,200)

        new = 'updated-local-test-password'
        response = self.client.post('/api/auth/password', headers=self.auth, json={
            'currentPassword': 'only-for-local-tests', 'newPassword': new})
        self.assertEqual(response.status_code, 200)
        self.account('account_a', 'login', new)

    def test_upgrade_existing_schema(self):
        old = api.DB_PATH.with_suffix('.legacy.sqlite3')
        self.addCleanup(old.unlink, missing_ok=True)
        with patch.object(api,'DB_PATH',old):
            conn = sqlite3.connect(old)
            conn.execute('CREATE TABLE projects (id TEXT PRIMARY KEY, owner_id TEXT, name TEXT, '
                         'data_json TEXT, created_at TEXT, updated_at TEXT)')
            conn.execute("INSERT INTO projects VALUES ('p','a','旧项目','{}','a','b')")
            conn.commit()
            conn.close()
            api.init_db()
            api.init_db()
            with api.database() as db:
                row = api.owned(db,{'id':'a'},'p')
                self.assertEqual((row['name'],row['revision'],row['deleted_at']),('旧项目',1,None))


if __name__ == '__main__':
    unittest.main()
