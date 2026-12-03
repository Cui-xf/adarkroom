/**
 * 云存档客户端
 *
 * - 页面启动时先 GET /api/save，拿到存档后再初始化游戏
 * - 存档写入 /api/save（PUT），2 秒防抖，页面隐藏/关闭时立即 flush
 * - 存档只保存在云端；浏览器本地不保存 gameState
 * - 没有后端 API（例如直接本地静态预览）时提示“离线开始”，不写任何存档
 */
(function () {
	'use strict';

	var API = '/api/save';
	var DEBOUNCE_MS = 2000;
	var RETRY_MS = 5000;

	var CloudSave = {
		loadedSave: null,
		loaded: false,
		failed: false,
		offline: false,
		error: null,
		dirty: null,
		timer: null,
		inFlight: false,
		promise: null,

		boot: function (startGame) {
			var self = this;
			this.promise.then(function () {
				if (self.failed) {
					self.showBootError(startGame);
					return;
				}
				startGame();
			});
		},

		getLoadedSave: function () {
			return this.loadedSave;
		},

		load: function () {
			var self = this;
			return this.request('GET').then(function (data) {
				self.loadedSave = (data && typeof data.save === 'string') ? data.save : null;
				self.loaded = true;
			}, function (err) {
				self.failed = true;
				self.error = err;
			});
		},

		request: function (method, saveString) {
			var body = (method === 'GET' || method === 'DELETE')
				? undefined
				: JSON.stringify({ save: saveString });
			return fetch(API, {
				method: method,
				credentials: 'same-origin',
				cache: 'no-store',
				headers: body ? { 'Content-Type': 'application/json' } : undefined,
				body: body
			}).then(function (res) {
				if (!res.ok) {
					throw new Error('HTTP ' + res.status);
				}
				return method === 'GET' ? res.json() : null;
			});
		},

		queueSave: function (state) {
			if (this.offline) {
				return;
			}
			var json;
			try {
				json = JSON.stringify(state);
			} catch (e) {
				return;
			}
			this.dirty = json;
			if (this.timer || this.inFlight) {
				return;
			}
			var self = this;
			this.timer = setTimeout(function () {
				self.timer = null;
				self.flush();
			}, DEBOUNCE_MS);
		},

		flush: function () {
			if (this.dirty === null || this.inFlight) {
				return;
			}
			var data = this.dirty;
			this.dirty = null;
			this.inFlight = true;
			var self = this;
			this.request('PUT', data).then(function () {
				self.inFlight = false;
				if (self.dirty !== null) {
					self.scheduleFlush(RETRY_MS);
				}
			}, function () {
				self.inFlight = false;
				if (self.dirty === null) {
					self.dirty = data;
				}
				self.scheduleFlush(RETRY_MS);
			});
		},

		scheduleFlush: function (delay) {
			if (this.timer || this.offline) {
				return;
			}
			var self = this;
			this.timer = setTimeout(function () {
				self.timer = null;
				self.flush();
			}, delay);
		},

		// 立即写入，返回 Promise（用于导入/重置）
		putSave: function (saveString) {
			this.dirty = null;
			return this.request('PUT', saveString);
		},

		saveNow: function (state) {
			this.dirty = null;
			return this.request('PUT', JSON.stringify(state));
		},

		deleteSave: function () {
			this.dirty = null;
			return this.request('DELETE');
		},

		// 页面关闭/切后台时尽量把最后一次改动送出去
		flushBeacon: function () {
			if (this.dirty === null || this.offline) {
				return;
			}
			var body = JSON.stringify({ save: this.dirty });
			this.dirty = null;
			try {
				fetch(API, {
					method: 'POST',
					credentials: 'same-origin',
					headers: { 'Content-Type': 'application/json' },
					body: body,
					keepalive: true
				});
			} catch (e) { /* 尽力而为 */ }
		},

		showBootError: function (startGame) {
			var self = this;
			var overlay = document.createElement('div');
			overlay.id = 'cloudSaveError';
			overlay.style.cssText =
				'position:fixed;inset:0;z-index:99999;background:#111;color:#eee;' +
				'font-family:Menlo,Consolas,monospace;font-size:14px;line-height:1.8;' +
				'display:flex;align-items:center;justify-content:center;text-align:center;padding:20px;';

			var box = document.createElement('div');
			box.innerHTML =
				'<div style="color:#c8a45c;font-weight:bold;margin-bottom:8px;">无法读取云端存档</div>' +
				'<div style="color:#999;margin-bottom:16px;">网络或服务异常，请检查网络后重试。</div>';

			var retry = document.createElement('button');
			retry.textContent = '重试';
			retry.style.cssText = 'margin:0 6px;padding:6px 16px;cursor:pointer;background:#2d2d2d;color:#eee;border:1px solid #666;border-radius:3px;';
			retry.onclick = function () { location.reload(); };

			var offline = document.createElement('button');
			offline.textContent = '离线开始（不保存）';
			offline.style.cssText = 'margin:0 6px;padding:6px 16px;cursor:pointer;background:#2d2d2d;color:#eee;border:1px solid #666;border-radius:3px;';
			offline.onclick = function () {
				self.offline = true;
				overlay.parentNode.removeChild(overlay);
				startGame();
			};

			box.appendChild(document.createElement('div')).appendChild(retry);
			box.lastChild.appendChild(offline);
			overlay.appendChild(box);
			document.body.appendChild(overlay);
		}
	};

	CloudSave.promise = CloudSave.load();
	window.CloudSave = CloudSave;

	window.addEventListener('pagehide', function () {
		CloudSave.flushBeacon();
	});
	document.addEventListener('visibilitychange', function () {
		if (document.visibilityState === 'hidden') {
			CloudSave.flushBeacon();
		}
	});
})();
