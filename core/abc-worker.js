/**
 * ABC Web Worker：把同步的搜索循环搬出主线程。
 * 主线程不再被 120 轮 × 24 蜜源阻塞，页面保持可交互，且支持中途取消。
 *
 * 用法：new Worker('core/abc-worker.js')  —— 经典 Worker，无需 type: 'module'
 */
/* global importScripts, CampusBeeABC */
importScripts('./abc.js');

var cancelled = false;

self.onmessage = function (event) {
  var msg = event.data || {};
  if (msg.type === 'cancel') {
    cancelled = true;
    return;
  }
  if (msg.type !== 'run') return;

  var id = msg.id;
  cancelled = false;
  var config = msg.config || {};
  var cycles = Math.max(1, Math.floor(+config.cycles || 120));
  // 控制消息频率：最多回传约 60 帧，避免 postMessage 成为新瓶颈
  var stride = Math.max(1, Math.floor(cycles / 60));

  try {
    var result = CampusBeeABC.run(config, {
      shouldStop: function () { return cancelled; },
      onCycle: function (info) {
        if (info.cycle % stride !== 0 && info.cycle !== cycles) return;
        self.postMessage({
          type: 'progress',
          id: id,
          cycle: info.cycle,
          best: info.best,
          history: info.history
        });
      }
    });
    self.postMessage({ type: 'done', id: id, result: result });
  } catch (err) {
    self.postMessage({
      type: 'error',
      id: id,
      message: (err && err.message) || 'ABC 运行失败'
    });
  }
};
