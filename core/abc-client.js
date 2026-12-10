/**
 * 主线程侧的 Worker 封装。把原来的同步 runABC() 换成 await runABCInWorker(...) 即可。
 * 返回 Promise<result>，result 结构与 abc.js 的 run() 一致，可直接喂给 drawMap / drawChart。
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.CampusBeeABCClient = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var seq = 0;

  /**
   * @param {object} config   同 abc.js 的 run(config)
   * @param {object} [options]
   * @param {string} [options.workerUrl='core/abc-worker.js']
   * @param {(info:{cycle:number,best:number,history:number[]})=>void} [options.onProgress]
   * @returns {{promise: Promise<object>, cancel: () => void}}
   */
  function start(config, options) {
    options = options || {};
    var worker = new Worker(options.workerUrl || 'core/abc-worker.js');
    var id = ++seq;
    var settled = false;
    var cancelled = false;

    var promise = new Promise(function (resolve, reject) {
      worker.onmessage = function (event) {
        var msg = event.data || {};
        if (msg.id !== id) return;
        if (msg.type === 'progress') {
          if (typeof options.onProgress === 'function') {
            options.onProgress({ cycle: msg.cycle, best: msg.best, history: msg.history });
          }
          return;
        }
        if (msg.type === 'done') {
          settled = true;
          worker.terminate();
          resolve(msg.result);
          return;
        }
        if (msg.type === 'error') {
          settled = true;
          worker.terminate();
          reject(new Error(msg.message || 'ABC 运行失败'));
        }
      };
      worker.onerror = function (e) {
        if (settled) return;
        settled = true;
        worker.terminate();
        reject(new Error((e && e.message) || 'Worker 启动失败，请检查 abc-worker.js 路径'));
      };
      worker.postMessage({ type: 'run', id: id, config: config });
    });

    return {
      promise: promise,
      cancel: function () {
        if (settled || cancelled) return;
        cancelled = true;
        worker.postMessage({ type: 'cancel', id: id });
      }
    };
  }

  return { start: start };
});
