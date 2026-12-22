/* global importScripts, CampusBeeABC */
importScripts('../data/yaohu.js', './walking.js', './abc.js?v=yaohu-1');

self.onmessage = function (event) {
  const { type, id, config } = event.data;
  if (type !== 'run') return;
  const stride = Math.max(1, Math.ceil((config.cycles || 120) / 50));
  try {
    const compute = config.compare ? CampusBeeABC.compare : CampusBeeABC.run;
    const result = compute(config, {
      onCycle(info) {
        if (info.cycle % stride === 0 || info.cycle === config.cycles) {
          self.postMessage({ type: 'progress', id, ...info });
        }
      }
    });
    self.postMessage({ type: 'done', id, result });
  } catch (err) {
    self.postMessage({ type: 'error', id, message: err.message || '选址计算失败' });
  }
};
