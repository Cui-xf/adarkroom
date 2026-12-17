/**
 * Multi-account management and per-account save sync.
 *
 * On Cloudflare, the Worker/D1 API is the source of truth. When the API is
 * not reachable (for example `node dev-server.js`), the same interface falls
 * back to localStorage so local development keeps working.
 */
var AccountManager = {
  API: '/api',
  CURRENT_KEY: 'adr.currentAccount',
  LOCAL_ACCOUNTS_KEY: 'adr.accounts',
  LOCAL_SAVE_PREFIX: 'adr.save.',
  PENDING_SAVE_PREFIX: 'adr.pending.',
  SAVE_DELAY: 1200,
  CLOUD_SYNC_INTERVAL: 8000,
  RETRY_DELAY: 3000,
  REQUEST_TIMEOUT: 10000,

  mode: 'local',
  _startGame: null,
  _started: false,
  _gateBusy: false,
  _pendingSave: null,
  _pendingFailed: false,
  _dirty: false,
  _lastQueuedSave: null,
  _lastSyncAt: 0,
  _saveTimer: null,
  _retryTimer: null,
  _saving: null,
  _generation: 0,

  encodeKey: function(name) {
    return encodeURIComponent(name);
  },

  normalizeName: function(name) {
    return String(name == null ? '' : name).replace(/^\s+|\s+$/g, '');
  },

  getCurrent: function() {
    try {
      return localStorage.getItem(AccountManager.CURRENT_KEY) || null;
    } catch(e) {
      return null;
    }
  },

  setCurrent: function(name) {
    try {
      if(name) localStorage.setItem(AccountManager.CURRENT_KEY, name);
      else localStorage.removeItem(AccountManager.CURRENT_KEY);
    } catch(e) {}
  },

  localSaveKey: function(name) {
    return AccountManager.LOCAL_SAVE_PREFIX + AccountManager.encodeKey(name);
  },

  pendingSaveKey: function(name) {
    return AccountManager.PENDING_SAVE_PREFIX + AccountManager.encodeKey(name);
  },

  pendingSaveTimeKey: function(name) {
    return AccountManager.PENDING_SAVE_PREFIX + 'time.' + AccountManager.encodeKey(name);
  },

  _storePendingSave: function(name, json) {
    try {
      localStorage.setItem(AccountManager.pendingSaveKey(name), json);
      localStorage.setItem(AccountManager.pendingSaveTimeKey(name), String(Date.now()));
    } catch(e) {}
  },

  _clearPendingSave: function(name) {
    try {
      localStorage.removeItem(AccountManager.pendingSaveKey(name));
      localStorage.removeItem(AccountManager.pendingSaveTimeKey(name));
    } catch(e) {}
  },

  _request: function(path, options) {
    options = options || {};
    var timeout = options.timeout || AccountManager.REQUEST_TIMEOUT;
    var fetchOpts = {};
    for(var key in options) {
      if(key !== 'timeout') fetchOpts[key] = options[key];
    }
    if(!fetchOpts.cache && (!fetchOpts.method || fetchOpts.method === 'GET')) {
      fetchOpts.cache = 'no-store';
    }

    var controller = null;
    var timer = null;
    if(typeof AbortController != 'undefined') {
      controller = new AbortController();
      fetchOpts.signal = controller.signal;
      timer = window.setTimeout(function() {
        controller.abort();
      }, timeout);
    }

    return fetch(AccountManager.API + path, fetchOpts).then(function(res) {
      if(timer) window.clearTimeout(timer);
      return res.text().then(function(text) {
        var data = null;
        if(text) {
          try { data = JSON.parse(text); } catch(e) { data = null; }
        }
        if(!res.ok) {
          var err = new Error((data && data.error) || ('http_' + res.status));
          err.status = res.status;
          throw err;
        }
        return data;
      });
    }, function(err) {
      if(timer) window.clearTimeout(timer);
      throw err;
    });
  },

  detectMode: function() {
    return AccountManager._request('/accounts', { timeout: 5000 }).then(function(data) {
      AccountManager.mode = data && Array.isArray(data.accounts) ? 'cloud' : 'local';
    }, function() {
      AccountManager.mode = 'local';
    });
  },

  /* ---------- local fallback storage ---------- */

  _localAccountsRaw: function() {
    try {
      var list = JSON.parse(localStorage.getItem(AccountManager.LOCAL_ACCOUNTS_KEY) || '[]');
      return Array.isArray(list) ? list : [];
    } catch(e) {
      return [];
    }
  },

  _writeLocalAccounts: function(list) {
    try {
      localStorage.setItem(AccountManager.LOCAL_ACCOUNTS_KEY, JSON.stringify(list));
    } catch(e) {}
  },

  _localListAccounts: function() {
    return AccountManager._localAccountsRaw().map(function(acc) {
      var hasSave = false;
      try {
        hasSave = localStorage.getItem(AccountManager.localSaveKey(acc.name)) != null;
      } catch(e) {}
      return {
        name: acc.name,
        createdAt: acc.createdAt,
        updatedAt: acc.updatedAt,
        hasSave: hasSave
      };
    });
  },

  _markLocalUpdated: function(name, hasSave) {
    var list = AccountManager._localAccountsRaw();
    for(var i = 0; i < list.length; i++) {
      if(list[i].name === name) {
        list[i].updatedAt = Date.now();
        if(typeof hasSave == 'boolean') list[i].hasSave = hasSave;
        AccountManager._writeLocalAccounts(list);
        return;
      }
    }
  },

  /* ---------- account API ---------- */

  listAccounts: function() {
    if(AccountManager.mode === 'cloud') {
      return AccountManager._request('/accounts').then(function(data) {
        return (data && data.accounts) || [];
      });
    }
    return Promise.resolve(AccountManager._localListAccounts());
  },

  register: function(name) {
    name = AccountManager.normalizeName(name);
    if(!name) {
      return Promise.reject(new Error('account_name_required'));
    }
    if(AccountManager.mode === 'cloud') {
      return AccountManager._request('/accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name })
      }).then(function(data) {
        return {
          account: data && data.account,
          created: Boolean(data && data.created)
        };
      });
    }

    var list = AccountManager._localAccountsRaw();
    for(var i = 0; i < list.length; i++) {
      if(list[i].name === name) {
        return Promise.resolve({
          account: {
            name: list[i].name,
            createdAt: list[i].createdAt,
            updatedAt: list[i].updatedAt,
            hasSave: Boolean(localStorage.getItem(AccountManager.localSaveKey(name)))
          },
          created: false
        });
      }
    }
    var now = Date.now();
    var account = {
      name: name,
      createdAt: now,
      updatedAt: now,
      hasSave: false
    };
    list.push(account);
    AccountManager._writeLocalAccounts(list);
    return Promise.resolve({ account: account, created: true });
  },

  loadSave: function(name) {
    if(AccountManager.mode === 'cloud') {
      return AccountManager._request('/save?name=' + AccountManager.encodeKey(name)).then(function(data) {
        return data && data.save != null ? data.save : null;
      });
    }

    var accounts = AccountManager._localAccountsRaw();
    var exists = false;
    for(var i = 0; i < accounts.length; i++) {
      if(accounts[i].name === name) {
        exists = true;
        break;
      }
    }
    if(!exists) {
      var err = new Error('account_not_found');
      err.status = 404;
      return Promise.reject(err);
    }
    try {
      return Promise.resolve(localStorage.getItem(AccountManager.localSaveKey(name)));
    } catch(e) {
      return Promise.resolve(null);
    }
  },

  /**
   * Load a save for an account. If a cloud write failed earlier, a local
   * pending copy wins over the older server copy and is retried now.
   */
  loadPreferredSave: function(name) {
    var pending = null;
    var pendingAt = 0;
    if(AccountManager.mode === 'cloud') {
      try {
        pending = localStorage.getItem(AccountManager.pendingSaveKey(name));
        pendingAt = Number(localStorage.getItem(AccountManager.pendingSaveTimeKey(name))) || 0;
      } catch(e) {}
    }
    if(pending != null) {
      return AccountManager._request('/save?name=' + AccountManager.encodeKey(name)).then(function(data) {
        var serverSave = data && data.save != null ? data.save : null;
        var serverAt = Number(data && data.updatedAt) || 0;
        if(serverSave === pending) {
          AccountManager._clearPendingSave(name);
          return pending;
        }
        // Another device wrote a newer save; do not overwrite it.
        if(serverAt > pendingAt) {
          AccountManager._clearPendingSave(name);
          return serverSave;
        }
        return AccountManager.writeSave(name, pending).then(function() {
          return pending;
        }, function() {
          return pending;
        });
      }, function(err) {
        if(err && err.status === 404) throw err;
        // Offline: keep playing from the pending local copy.
        return pending;
      });
    }
    return AccountManager.loadSave(name);
  },

  writeSave: function(name, json) {
    if(AccountManager.mode === 'cloud') {
      return AccountManager._request('/save?name=' + AccountManager.encodeKey(name), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: json
      }).then(function() {
        AccountManager._clearPendingSave(name);
      });
    }

    try {
      localStorage.setItem(AccountManager.localSaveKey(name), json);
      AccountManager._markLocalUpdated(name, true);
    } catch(e) {}
    return Promise.resolve();
  },

  deleteAccount: function(name) {
    if(AccountManager.mode === 'cloud') {
      return AccountManager._request('/accounts?name=' + AccountManager.encodeKey(name), {
        method: 'DELETE'
      }).then(function() {
        AccountManager._clearPendingSave(name);
      });
    }

    var list = AccountManager._localAccountsRaw().filter(function(acc) {
      return acc.name !== name;
    });
    AccountManager._writeLocalAccounts(list);
    try {
      localStorage.removeItem(AccountManager.localSaveKey(name));
    } catch(e) {}
    AccountManager._clearPendingSave(name);
    return Promise.resolve();
  },

  /* ---------- save sync ---------- */

  _clearSaveTimers: function() {
    if(AccountManager._saveTimer) {
      window.clearTimeout(AccountManager._saveTimer);
      AccountManager._saveTimer = null;
    }
    if(AccountManager._retryTimer) {
      window.clearTimeout(AccountManager._retryTimer);
      AccountManager._retryTimer = null;
    }
  },

  queueSave: function(json) {
    if(!AccountManager.getCurrent() || json == null) return;
    // Skip unchanged snapshots unless the previous write failed and needs a retry.
    if(!AccountManager._pendingFailed && json === AccountManager._lastQueuedSave) return;
    AccountManager._lastQueuedSave = json;
    AccountManager._pendingSave = json;
    AccountManager._pendingFailed = false;
    AccountManager._dirty = true;
    AccountManager._scheduleSave(AccountManager._nextSaveDelay());
  },

  _nextSaveDelay: function() {
    if(AccountManager.mode !== 'cloud') return AccountManager.SAVE_DELAY;
    var elapsed = Date.now() - AccountManager._lastSyncAt;
    if(elapsed >= AccountManager.CLOUD_SYNC_INTERVAL) return AccountManager.SAVE_DELAY;
    return Math.max(AccountManager.SAVE_DELAY, AccountManager.CLOUD_SYNC_INTERVAL - elapsed);
  },

  _scheduleSave: function(delay) {
    if(AccountManager._saveTimer || AccountManager._saving) return;
    AccountManager._saveTimer = window.setTimeout(function() {
      AccountManager._saveTimer = null;
      AccountManager._flushSave().catch(function() {});
    }, delay);
  },

  _flushSave: function() {
    if(AccountManager._saving) return AccountManager._saving;
    var name = AccountManager.getCurrent();
    if(!name || AccountManager._pendingSave == null) {
      AccountManager._dirty = false;
      return Promise.resolve();
    }

    var json = AccountManager._pendingSave;
    var generation = AccountManager._generation;
    AccountManager._pendingSave = null;
    AccountManager._dirty = false;
    AccountManager._lastSyncAt = Date.now();

    var p = AccountManager.writeSave(name, json).then(function() {
      if(AccountManager._saving === p) AccountManager._saving = null;
      AccountManager._pendingFailed = false;
      if(generation === AccountManager._generation && AccountManager._pendingSave != null) {
        AccountManager._scheduleSave(AccountManager._nextSaveDelay());
      }
    }, function(err) {
      if(AccountManager._saving === p) AccountManager._saving = null;
      if(generation === AccountManager._generation) {
        AccountManager._pendingFailed = true;
        if(AccountManager.mode === 'cloud') {
          AccountManager._storePendingSave(name, json);
        }
        if(AccountManager._pendingSave == null) AccountManager._pendingSave = json;
        AccountManager._dirty = true;
        // Client errors like 404 (account deleted) will not fix themselves;
        // don't retry forever and waste Cloudflare requests.
        var status = err && err.status;
        var retryable = !status || status === 408 || status === 429 || status >= 500;
        if(retryable && !AccountManager._retryTimer) {
          AccountManager._retryTimer = window.setTimeout(function() {
            AccountManager._retryTimer = null;
            AccountManager._flushSave().catch(function() {});
          }, AccountManager.RETRY_DELAY);
        }
      }
      throw err;
    });
    AccountManager._saving = p;
    return p;
  },

  flushSave: function() {
    AccountManager._clearSaveTimers();
    if(AccountManager._saving) {
      var current = AccountManager._saving;
      return current.catch(function() {}).then(function() {
        AccountManager._clearSaveTimers();
        if(AccountManager._pendingSave == null) return;
        return AccountManager._flushSave();
      });
    }
    if(AccountManager._pendingSave == null) return Promise.resolve();
    return AccountManager._flushSave();
  },

  replaceCurrentSave: function(json) {
    var name = AccountManager.getCurrent();
    if(!name) return Promise.resolve();
    AccountManager._clearSaveTimers();
    AccountManager._pendingSave = null;
    AccountManager._pendingFailed = false;
    AccountManager._dirty = false;
    AccountManager._generation++;
    var generation = AccountManager._generation;
    var previous = AccountManager._saving;

    var run = function() {
      if(generation !== AccountManager._generation) return Promise.resolve();
      AccountManager._lastSyncAt = Date.now();
      return AccountManager.writeSave(name, json).then(function() {
        AccountManager._lastQueuedSave = json;
      }, function(err) {
        if(AccountManager.mode === 'cloud') {
          AccountManager._storePendingSave(name, json);
        }
        throw err;
      });
    };
    var p = previous ? previous.catch(function() {}).then(run) : run();
    AccountManager._saving = p;
    var clear = function() {
      if(AccountManager._saving === p) AccountManager._saving = null;
    };
    p.then(clear, clear);
    return p;
  },

  flushOnUnload: function() {
    var json = AccountManager._pendingSave;
    if(json == null) return;
    var name = AccountManager.getCurrent();
    if(!name) return;
    var failed = AccountManager._pendingFailed;
    AccountManager._pendingSave = null;
    AccountManager._dirty = false;

    if(AccountManager.mode !== 'cloud') {
      try { localStorage.setItem(AccountManager.localSaveKey(name), json); } catch(e) {}
      return;
    }

    if(failed) {
      // This failed write is already stored as a pending override. Leave it
      // for the next boot so a newer save from another device can win.
      return;
    }

    var url = AccountManager.API + '/save?name=' + AccountManager.encodeKey(name);
    AccountManager._storePendingSave(name, json);
    AccountManager._lastSyncAt = Date.now();
    try {
      if(navigator.sendBeacon) {
        var blob = new Blob([json], { type: 'application/json' });
        if(navigator.sendBeacon(url, blob)) return;
      }
    } catch(e) {}
    try {
      fetch(url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: json,
        keepalive: true
      });
    } catch(e) {}
  },

  /* ---------- account switching ---------- */

  switchTo: function(name) {
    name = AccountManager.normalizeName(name);
    if(!name) return Promise.reject(new Error('account_name_required'));
    if(AccountManager.getCurrent() === name) {
      UI.closeSheet();
      return Promise.resolve();
    }
    return AccountManager.flushSave().then(function() {
      return AccountManager.loadPreferredSave(name);
    }).then(function(save) {
      AccountManager.setCurrent(name);
      try {
        if(save != null) localStorage.gameState = save;
        else localStorage.removeItem('gameState');
      } catch(e) {}
      AccountManager._clearSaveTimers();
      AccountManager._pendingSave = null;
      AccountManager._pendingFailed = false;
      AccountManager._dirty = false;
      AccountManager._generation++;
      UI.closeSheet(true);
      location.reload();
    });
  },

  createAndSwitch: function(name) {
    name = AccountManager.normalizeName(name);
    if(!name) return Promise.reject(new Error('account_name_required'));
    if(AccountManager.getCurrent() === name) {
      return Promise.reject(new Error('account_exists'));
    }
    return AccountManager.flushSave().then(function() {
      return AccountManager.register(name);
    }).then(function(result) {
      if(!result.created) {
        throw new Error('account_exists');
      }
      return AccountManager.loadPreferredSave(name).then(function(save) {
        AccountManager.setCurrent(name);
        try {
          if(save != null) localStorage.gameState = save;
          else localStorage.removeItem('gameState');
        } catch(e) {}
        AccountManager._clearSaveTimers();
        AccountManager._pendingSave = null;
        AccountManager._pendingFailed = false;
        AccountManager._dirty = false;
        AccountManager._generation++;
        UI.closeSheet(true);
        location.reload();
      });
    });
  },

  removeAccount: function(name) {
    return AccountManager.deleteAccount(name).then(function() {
      try {
        localStorage.removeItem(AccountManager.localSaveKey(name));
      } catch(e) {}
      AccountManager._clearPendingSave(name);
      if(AccountManager.getCurrent() === name) {
        AccountManager.setCurrent(null);
        try {
          localStorage.removeItem('gameState');
        } catch(e) {}
        AccountManager._clearSaveTimers();
        AccountManager._pendingSave = null;
        AccountManager._pendingFailed = false;
        AccountManager._dirty = false;
        AccountManager._generation++;
        UI.closeSheet(true);
        location.reload();
        return true;
      }
      return false;
    });
  },

  /* ---------- account manager UI ---------- */

  _errorText: function(err) {
    var code = err && err.message;
    if(code === 'account_name_required') return _('account name required');
    if(code === 'account_exists') return _('account exists');
    if(code === 'account_not_found') return _('account not found');
    return _('sync failed');
  },

  openManager: function() {
    var root = $('<div class="accountManager"></div>');
    var errorBox = $('<div class="accountError" aria-live="polite"></div>').appendTo(root);
    function showError(text) {
      errorBox.text(text || '');
    }

    var currentName = AccountManager.getCurrent();
    if(currentName) {
      var currentRow = $('<div class="accountCurrent"></div>').appendTo(root);
      $('<span class="accountCurrentLabel"></span>').text(_('current account') + ': ').appendTo(currentRow);
      $('<span class="accountCurrentName"></span>').text(currentName).appendTo(currentRow);
    }

    var createForm = $('<form class="accountCreateForm"></form>').appendTo(root);
    var input = $('<input type="text" class="accountInput" autocomplete="off" autocapitalize="off" spellcheck="false">')
      .attr('placeholder', _('new account'))
      .appendTo(createForm);
    var createBtn = $('<button type="submit" class="accountPrimaryBtn"></button>')
      .text(_('create and switch'))
      .appendTo(createForm);

    function setBusy(flag) {
      createBtn.prop('disabled', Boolean(flag));
      input.prop('disabled', Boolean(flag));
    }

    createForm.on('submit', function(e) {
      e.preventDefault();
      var name = AccountManager.normalizeName(input.val());
      if(!name) {
        showError(_('account name required'));
        return;
      }
      showError('');
      setBusy(true);
      AccountManager.createAndSwitch(name).catch(function(err) {
        setBusy(false);
        showError(AccountManager._errorText(err));
      });
    });

    var list = $('<div class="accountList"></div>').appendTo(root);

    function loadList() {
      list.empty().append($('<div class="accountLoading"></div>').text(_('loading...')));
      AccountManager.listAccounts().then(function(accounts) {
        list.empty();
        if(!accounts.length) {
          list.append($('<div class="accountEmpty"></div>').text(_('no accounts yet')));
          return;
        }
        accounts.forEach(function(acc) {
          var isCurrent = acc.name === AccountManager.getCurrent();
          var row = $('<div class="accountRow"></div>').appendTo(list);
          var nameBtn = $('<button type="button" class="menuItem accountNameBtn"></button>')
            .toggleClass('selected', isCurrent)
            .appendTo(row);
          $('<span class="accountNameText"></span>').text(acc.name).appendTo(nameBtn);
          if(isCurrent) {
            $('<span class="accountBadge"></span>').text(_('current')).appendTo(nameBtn);
          }
          nameBtn.on('click', function() {
            if(isCurrent) {
              UI.closeSheet();
              return;
            }
            showError('');
            setBusy(true);
            AccountManager.switchTo(acc.name).catch(function(err) {
              setBusy(false);
              showError(AccountManager._errorText(err));
            });
          });

          $('<button type="button" class="accountDeleteBtn"></button>')
            .text(_('delete'))
            .on('click', function() {
              AccountManager.openDeleteConfirm(acc.name);
            })
            .appendTo(row);
        });
      }).catch(function() {
        list.empty().append($('<div class="accountError"></div>').text(_('sync failed')));
      });
    }

    UI.openSheet(_('account management'), root);
    loadList();
  },

  openDeleteConfirm: function(name) {
    var root = $('<div class="accountConfirm"></div>');
    $('<p class="accountConfirmText"></p>')
      .text(_('delete account?') + ' ' + name)
      .appendTo(root);
    var errorBox = $('<div class="accountError" aria-live="polite"></div>').appendTo(root);
    var actions = $('<div class="accountConfirmActions"></div>').appendTo(root);

    $('<button type="button" class="menuItem"></button>')
      .text(_('cancel'))
      .on('click', function() {
        AccountManager.openManager();
      })
      .appendTo(actions);

    var deleteBtn = $('<button type="button" class="menuItem danger"></button>')
      .text(_('delete'))
      .appendTo(actions);
    deleteBtn.on('click', function() {
      deleteBtn.prop('disabled', true);
      actions.find('button').prop('disabled', true);
      AccountManager.removeAccount(name).then(function(wasCurrent) {
        if(!wasCurrent) {
          AccountManager.openManager();
        }
      }).catch(function(err) {
        actions.find('button').prop('disabled', false);
        errorBox.text(AccountManager._errorText(err));
      });
    });

    UI.openSheet(_('delete account'), root);
  },

  /* ---------- boot / account gate ---------- */

  _initGate: function() {
    var form = $('#accountGateForm');
    if(!form.length) return;
    form.off('submit.accountGate').on('submit.accountGate', function(e) {
      e.preventDefault();
      AccountManager._submitGate();
    });
  },

  _showGate: function(state, message) {
    var gate = $('#accountGate');
    if(!gate.length) return;
    gate.prop('hidden', false);
    $('#accountGateHint').text(state === 'loading' ? _('loading...') : _('enter account name'));
    $('#accountGateError').text(message || '');
    $('#accountGateInput').attr('placeholder', _('account name'));
    $('#accountGateSubmit').text(_('start'));

    if(state === 'loading') {
      $('#accountGateForm').prop('hidden', true);
      $('#accountGateList').empty();
      return;
    }

    $('#accountGateForm').prop('hidden', false);
    AccountManager._renderGateAccounts();
  },

  _renderGateAccounts: function() {
    var list = $('#accountGateList');
    list.empty();
    AccountManager.listAccounts().then(function(accounts) {
      list.empty();
      if(!accounts.length) return;
      $('<div class="accountGateListTitle"></div>').text(_('registered accounts')).appendTo(list);
      var items = $('<div class="accountGateItems"></div>').appendTo(list);
      accounts.forEach(function(acc) {
        $('<button type="button" class="accountChip"></button>')
          .text(acc.name)
          .on('click', function() {
            AccountManager._submitGate(acc.name);
          })
          .appendTo(items);
      });
    }).catch(function() {});
  },

  _hideGate: function() {
    $('#accountGate').prop('hidden', true);
  },

  _submitGate: function(nameOverride) {
    if(AccountManager._gateBusy) return;
    var input = $('#accountGateInput');
    var name = AccountManager.normalizeName(
      typeof nameOverride == 'string' ? nameOverride : input.val()
    );
    if(!name) {
      $('#accountGateError').text(_('account name required'));
      return;
    }

    var hadLegacySave = false;
    try {
      hadLegacySave = !AccountManager.getCurrent() && localStorage.getItem('gameState') != null;
    } catch(e) {}

    AccountManager._gateBusy = true;
    $('#accountGateError').text('');
    $('#accountGateSubmit').prop('disabled', true);
    $('#accountGateInput').prop('disabled', true);

    AccountManager.register(name).then(function() {
      return AccountManager.loadPreferredSave(name).then(function(save) {
        AccountManager.setCurrent(name);
        try {
          if(save != null) {
            localStorage.gameState = save;
          } else if(!hadLegacySave) {
            localStorage.removeItem('gameState');
          }
        } catch(e) {}

        AccountManager._gateBusy = false;
        $('#accountGateSubmit').prop('disabled', false);
        $('#accountGateInput').prop('disabled', false);
        input.val('');
        AccountManager._startOnce();

        if(hadLegacySave && save == null && localStorage.gameState != null) {
          AccountManager.queueSave(localStorage.gameState);
        }
      });
    }).catch(function(err) {
      AccountManager._gateBusy = false;
      $('#accountGateSubmit').prop('disabled', false);
      $('#accountGateInput').prop('disabled', false);
      $('#accountGateError').text(AccountManager._errorText(err));
    });
  },

  _startOnce: function() {
    if(AccountManager._started) return;
    AccountManager._started = true;
    AccountManager._hideGate();
    window.addEventListener('pagehide', AccountManager.flushOnUnload);
    document.addEventListener('visibilitychange', function() {
      if(document.visibilityState === 'hidden') {
        AccountManager.flushOnUnload();
      }
    });
    if(typeof AccountManager._startGame == 'function') {
      AccountManager._startGame();
    }
  },

  boot: function(startGame) {
    AccountManager._startGame = startGame || function() {};
    AccountManager._initGate();
    AccountManager._showGate('loading');

    AccountManager.detectMode().then(function() {
      var current = AccountManager.getCurrent();
      if(!current) {
        AccountManager._showGate('form');
        return;
      }

      AccountManager.loadPreferredSave(current).then(function(save) {
        try {
          if(save != null) localStorage.gameState = save;
          else localStorage.removeItem('gameState');
        } catch(e) {}
        AccountManager._hideGate();
        AccountManager._startOnce();
      }).catch(function(err) {
        if(err && err.status === 404) {
          AccountManager.setCurrent(null);
          try {
            localStorage.removeItem('gameState');
          } catch(e) {}
          AccountManager._showGate('form', _('account not found'));
          return;
        }
        // Network error: keep playing from the local cache.
        AccountManager._hideGate();
        AccountManager._startOnce();
      });
    });
  }
};
