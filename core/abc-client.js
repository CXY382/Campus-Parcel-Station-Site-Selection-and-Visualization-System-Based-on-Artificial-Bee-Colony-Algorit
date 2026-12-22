/* 每次计算独占一个 Worker。终止 Worker 后立即结束对应的 Promise。 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.CampusBeeABCClient = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var seq = 0;

  function start(config, options = {}) {
    const id = ++seq;
    let worker, timer, finish;
    const promise = new Promise((resolve, reject) => {
      let settled = false;
      finish = (error, result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (worker) worker.terminate();
        if (error) reject(error);
        else resolve(result);
      };
      // 双击打开的本地网页可能禁止加载 Worker，此时直接使用同一内核。
      if (typeof Worker === 'undefined' || location.protocol === 'file:') {
        timer = setTimeout(() => {
          try {
            const compute = config.compare ? CampusBeeABC.compare : CampusBeeABC.run;
            finish(null, compute(config, { onCycle: options.onProgress }));
          } catch (error) { finish(error); }
        }, 30);
        return;
      }
      worker = new Worker(options.workerUrl || 'core/abc-worker.js?v=planning-1');
      worker.onmessage = event => {
        const msg = event.data;
        if (settled || msg.id !== id) return;
        if (msg.type === 'progress' && options.onProgress) options.onProgress(msg);
        if (msg.type === 'done') finish(null, msg.result);
        if (msg.type === 'error') finish(new Error(msg.message || '计算出错'));
      };
      worker.onerror = event => finish(new Error(event.message || '无法加载计算模块，请刷新页面'));
      worker.postMessage({ type: 'run', id, config });
    });
    return {
      promise,
      cancel() { finish(new DOMException('已停止计算', 'AbortError')); }
    };
  }

  return { start };
});
