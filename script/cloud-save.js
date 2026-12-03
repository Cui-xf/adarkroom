/**
 * 云存档客户端（账号版）
 *
 * - 启动时先查登录态：未登录显示账号输入框，登录后才初始化游戏
 * - 存档按账号隔离，读写 /api/save
 * - 存档只保存在云端；浏览器只保存 HttpOnly 的登录 Cookie
 * - 登录时若账号下无存档，worker 会自动把旧匿名存档复制过来（不删除原数据）
 * - 若账号与本机旧匿名存档同时存在，由用户选择使用哪一份
 */
(function () {
	'use strict';

	var SAVE_API = '/api/save';
	var SESSION_API = '/api/session';
	var LOGIN_API = '/api/login';
	var LOGOUT_API = '/api/logout';
	var ADOPT_API = '/api/adopt-legacy';
	var DEBOUNCE_MS = 2000;
	var RETRY_MS = 5000;

	var CSS =
		'#cloudAccountGate {' +
		'  position: fixed; inset: 0; z-index: 1003; display: none;' +
		'  align-items: center; justify-content: center;' +
		'  background: #111; color: #eee;' +
		'  font-family: Menlo, Consolas, monospace;' +
		'}' +
		'#cloudAccountGate .cs-box {' +
		'  width: 480px; max-width: 88vw; padding: 24px;' +
		'  background: #1a1a1a; border: 1px solid #444; border-radius: 6px;' +
		'  line-height: 1.6;' +
		'}' +
		'#cloudAccountGate .cs-title {' +
		'  font-size: 28px; color: #c8a45c; font-weight: bold; margin-bottom: 12px;' +
		'}' +
		'#cloudAccountGate .cs-desc {' +
		'  font-size: 18px; color: #aaa; margin-bottom: 16px;' +
		'}' +
		'#cloudAccountGate input {' +
		'  width: 100%; box-sizing: border-box; padding: 12px;' +
		'  font: inherit; font-size: 24px;' +
		'  color: #eee; background: #252525;' +
		'  border: 1px solid #555; border-radius: 4px;' +
		'}' +
		'#cloudAccountGate button {' +
		'  width: 100%; margin-top: 12px; padding: 12px;' +
		'  font: inherit; font-size: 22px; cursor: pointer;' +
		'  color: #eee; background: #2d2d2d; border: 1px solid #666; border-radius: 4px;' +
		'}' +
		'#cloudAccountGate button:hover { background: #3a3a3a; }' +
		'#cloudAccountGate button:disabled { color: #777; cursor: default; }' +
		'#cloudAccountGate .cs-error {' +
		'  min-height: 22px; margin-top: 10px; font-size: 18px; color: #e07a7a;' +
		'}' +
		'#cloudAccountGate .cs-choice {' +
		'  margin-top: 8px; border-top: 1px solid #444; padding-top: 12px;' +
		'}' +
		'#cloudAccountBadge {' +
		'  position: fixed; top: 8px; left: 8px; z-index: 1001;' +
		'  padding: 4px 8px; font-family: Menlo, Consolas, monospace; font-size: 16px;' +
		'  color: #999; background: rgba(20, 20, 20, 0.85);' +
		'  border: 1px solid #444; border-radius: 4px;' +
		'}' +
		'#cloudAccountBadge button {' +
		'  margin-left: 10px; padding: 2px 8px; font: inherit; font-size: 15px;' +
		'  color: #eee; background: #2d2d2d; border: 1px solid #666; border-radius: 3px; cursor: pointer;' +
		'}' +
		'#cloudSessionExpired {' +
		'  position: fixed; left: 50%; top: 12px; transform: translateX(-50%); z-index: 1004;' +
		'  padding: 10px 16px; font-family: Menlo, Consolas, monospace; font-size: 18px;' +
		'  color: #fff; background: #5a1f1f; border-radius: 4px; cursor: pointer;' +
		'}';

	var CloudSave = {
		account: null,
		loadedSave: null,
		loaded: false,
		failed: false,
		offline: false,
		error: null,
		dirty: null,
		timer: null,
		inFlight: false,
		promise: null,
		gate: null,
		badge: null,
		startGame: null,
		started: false,
		expiredShown: false,

		boot: function (startGame) {
			var self = this;
			this.startGame = startGame;
			this.promise.then(function () {
				if (self.failed) {
					self.showBootError(startGame);
					return;
				}
				if (!self.account) {
					self.showLogin();
					return;
				}
				self.loadSave();
			});
		},

		getLoadedSave: function () {
			return this.loadedSave;
		},

		request: function (method, path, payload) {
			var body = payload === undefined ? undefined : JSON.stringify(payload);
			return fetch(path, {
				method: method,
				credentials: 'same-origin',
				cache: 'no-store',
				headers: body ? { 'Content-Type': 'application/json' } : undefined,
				body: body
			}).then(function (res) {
				if (!res.ok) {
					var err = new Error('HTTP ' + res.status);
					err.status = res.status;
					throw err;
				}
				return res.json().catch(function () { return null; });
			});
		},

		load: function () {
			var self = this;
			return this.request('GET', SESSION_API).then(function (data) {
				self.account = (data && typeof data.account === 'string') ? data.account : null;
			}, function (err) {
				self.failed = true;
				self.error = err;
			});
		},

		loadSave: function () {
			var self = this;
			this.request('GET', SAVE_API).then(function (data) {
				self.loadedSave = (data && typeof data.save === 'string') ? data.save : null;
				self.loaded = true;
				self.hideGate();
				self.buildBadge();
				if (!self.started) {
					self.started = true;
					self.startGame();
				}
			}, function (err) {
				if (err.status === 401) {
					self.account = null;
					self.showLogin();
					return;
				}
				self.failed = true;
				self.error = err;
				self.showBootError(self.startGame);
			});
		},

		// ---------- 账号界面 ----------

		createGate: function () {
			var gate = document.createElement('div');
			gate.id = 'cloudAccountGate';
			document.body.appendChild(gate);
			this.gate = gate;
			return gate;
		},

		hideGate: function () {
			if (this.gate) {
				this.gate.style.display = 'none';
			}
		},

		showLogin: function () {
			var self = this;
			var gate = this.gate || this.createGate();
			gate.innerHTML = '';

			var box = document.createElement('div');
			box.className = 'cs-box';

			var title = document.createElement('div');
			title.className = 'cs-title';
			title.textContent = 'A Dark Room · 云端存档';

			var desc = document.createElement('div');
			desc.className = 'cs-desc';
			desc.textContent = '输入账号名进入。首次使用会自动创建账号；在其他设备登录同一账号即可继续存档。';

			var input = document.createElement('input');
			input.id = 'csAccountInput';
			input.maxLength = 64;
			input.placeholder = '账号名';
			input.autocomplete = 'username';

			var err = document.createElement('div');
			err.className = 'cs-error';

			var btn = document.createElement('button');
			btn.textContent = '进入';

			box.appendChild(title);
			box.appendChild(desc);
			box.appendChild(input);
			box.appendChild(btn);
			box.appendChild(err);
			gate.appendChild(box);
			gate.style.display = 'flex';

			var submit = function () {
				self.login(input.value, btn, err);
			};
			btn.onclick = submit;
			input.addEventListener('keydown', function (e) {
				if (e.key === 'Enter') {
					submit();
				}
			});
			input.focus();
		},

		login: function (name, btn, errEl) {
			var self = this;
			var account = (name || '').trim();
			if (!account) {
				errEl.textContent = '请输入账号名。';
				return;
			}
			btn.disabled = true;
			btn.textContent = '连接中…';
			errEl.textContent = '';

			this.request('POST', LOGIN_API, { account: account }).then(function (data) {
				if (!data || typeof data.account !== 'string') {
					throw new Error('bad response');
				}
				self.account = data.account;
				if (data.legacyAvailable) {
					self.showLegacyChoice();
					return;
				}
				self.loadSave();
			}, function (e) {
				btn.disabled = false;
				btn.textContent = '进入';
				if (e && e.status === 400) {
					errEl.textContent = '账号名不合法（1-64 个字符）。';
				} else {
					errEl.textContent = '无法连接服务器，请重试。';
				}
			});
		},

		showLegacyChoice: function () {
			var self = this;
			var gate = this.gate || this.createGate();
			gate.innerHTML = '';

			var box = document.createElement('div');
			box.className = 'cs-box';

			var title = document.createElement('div');
			title.className = 'cs-title';
			title.textContent = '选择存档';

			var desc = document.createElement('div');
			desc.className = 'cs-desc';
			desc.textContent = '该账号已有云端存档，同时检测到本机有一份旧的匿名存档。要使用哪一份？';

			var useLocal = document.createElement('button');
			useLocal.textContent = '使用本机存档';
			useLocal.onclick = function () {
				useLocal.disabled = true;
				useLocal.textContent = '处理中…';
				self.request('POST', ADOPT_API).then(function () {
					self.loadSave();
				}, function () {
					useLocal.disabled = false;
					useLocal.textContent = '使用本机存档';
					desc.textContent = '合并失败，请检查网络后重试。';
				});
			};

			var useCloud = document.createElement('button');
			useCloud.textContent = '使用云端存档';
			useCloud.onclick = function () {
				self.loadSave();
			};

			var wrap = document.createElement('div');
			wrap.className = 'cs-choice';
			wrap.appendChild(useLocal);
			wrap.appendChild(useCloud);

			box.appendChild(title);
			box.appendChild(desc);
			box.appendChild(wrap);
			gate.appendChild(box);
			gate.style.display = 'flex';
		},

		buildBadge: function () {
			if (this.badge || !this.account) {
				return;
			}
			var self = this;
			var badge = document.createElement('div');
			badge.id = 'cloudAccountBadge';

			var label = document.createElement('span');
			label.textContent = '账号: ' + this.account;

			var btn = document.createElement('button');
			btn.textContent = '切换';
			btn.onclick = function () {
				self.logout();
			};

			badge.appendChild(label);
			badge.appendChild(btn);
			document.body.appendChild(badge);
			this.badge = badge;
		},

		logout: function () {
			this.dirty = null;
			this.request('POST', LOGOUT_API).then(function () {
				location.reload();
			}, function () {
				location.reload();
			});
		},

		// ---------- 存档读写 ----------

		queueSave: function (state) {
			if (this.offline || !this.account) {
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
			this.request('PUT', SAVE_API, { save: data }).then(function () {
				self.inFlight = false;
				if (self.dirty !== null) {
					self.scheduleFlush(RETRY_MS);
				}
			}, function (err) {
				self.inFlight = false;
				if (err && err.status === 401) {
					self.showSessionExpired();
					return;
				}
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

		putSave: function (saveString) {
			this.dirty = null;
			return this.request('PUT', SAVE_API, { save: saveString });
		},

		saveNow: function (state) {
			this.dirty = null;
			return this.request('PUT', SAVE_API, { save: JSON.stringify(state) });
		},

		deleteSave: function () {
			this.dirty = null;
			return this.request('DELETE', SAVE_API);
		},

		flushBeacon: function () {
			if (this.dirty === null || this.offline || !this.account) {
				return;
			}
			var body = JSON.stringify({ save: this.dirty });
			this.dirty = null;
			try {
				fetch(SAVE_API, {
					method: 'POST',
					credentials: 'same-origin',
					headers: { 'Content-Type': 'application/json' },
					body: body,
					keepalive: true
				});
			} catch (e) { /* 尽力而为 */ }
		},

		// ---------- 错误提示 ----------

		showSessionExpired: function () {
			if (this.expiredShown) {
				return;
			}
			this.expiredShown = true;
			var bar = document.createElement('div');
			bar.id = 'cloudSessionExpired';
			bar.textContent = '登录已失效，点击重新登录';
			bar.onclick = function () {
				location.reload();
			};
			document.body.appendChild(bar);
		},

		showBootError: function (startGame) {
			var self = this;
			this.hideGate();
			var overlay = document.createElement('div');
			overlay.id = 'cloudSaveError';
			overlay.style.cssText =
				'position:fixed;inset:0;z-index:99999;background:#111;color:#eee;' +
				'font-family:Menlo,Consolas,monospace;font-size:18px;line-height:1.8;' +
				'display:flex;align-items:center;justify-content:center;text-align:center;padding:20px;';

			var box = document.createElement('div');
			var title = document.createElement('div');
			title.style.cssText = 'color:#c8a45c;font-weight:bold;margin-bottom:8px;font-size:26px;';
			title.textContent = '无法连接云端存档';
			var hint = document.createElement('div');
			hint.style.cssText = 'color:#999;margin-bottom:16px;';
			hint.textContent = '网络或服务异常，请检查网络后重试。';

			var retry = document.createElement('button');
			retry.textContent = '重试';
			retry.style.cssText = 'margin:0 6px;padding:8px 18px;font-size:20px;cursor:pointer;background:#2d2d2d;color:#eee;border:1px solid #666;border-radius:3px;';
			retry.onclick = function () { location.reload(); };

			var offline = document.createElement('button');
			offline.textContent = '离线开始（不保存）';
			offline.style.cssText = 'margin:0 6px;padding:8px 18px;font-size:20px;cursor:pointer;background:#2d2d2d;color:#eee;border:1px solid #666;border-radius:3px;';
			offline.onclick = function () {
				self.offline = true;
				if (overlay.parentNode) {
					overlay.parentNode.removeChild(overlay);
				}
				startGame();
			};

			box.appendChild(title);
			box.appendChild(hint);
			box.appendChild(retry);
			box.appendChild(offline);
			overlay.appendChild(box);
			document.body.appendChild(overlay);
		}
	};

	document.head.appendChild((function () {
		var style = document.createElement('style');
		style.textContent = CSS;
		return style;
	})());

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
