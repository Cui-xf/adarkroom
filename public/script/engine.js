(function() {
  var Engine = window.Engine = {

    SITE_URL: encodeURIComponent("http://adarkroom.doublespeakgames.com"),
    VERSION: 1.3,
    MAX_STORE: 99999999999999,
    SAVE_DISPLAY: 30 * 1000,
    GAME_OVER: false,

    // Available game speeds selectable from the menu.
    SPEEDS: [1, 2, 5, 20],

    //object event types
    topics: {},

    Perks: {
      'boxer': {
        name: _('boxer'),
        desc: _('punches do more damage'),
        /// TRANSLATORS : means with more force.
        notify: _('learned to throw punches with purpose')
      },
      'martial artist': {
        name: _('martial artist'),
        desc: _('punches do even more damage.'),
        notify: _('learned to fight quite effectively without weapons')
      },
      'unarmed master': {
        /// TRANSLATORS : master of unarmed combat
        name: _('unarmed master'),
        desc: _('punch twice as fast, and with even more force'),
        notify: _('learned to strike faster without weapons')
      },
      'barbarian': {
        name: _('barbarian'),
        desc: _('melee weapons deal more damage'),
        notify: _('learned to swing weapons with force')
      },
      'slow metabolism': {
        name: _('slow metabolism'),
        desc: _('go twice as far without eating'),
        notify: _('learned how to ignore the hunger')
      },
      'desert rat': {
        name: _('desert rat'),
        desc: _('go twice as far without drinking'),
        notify: _('learned to love the dry air')
      },
      'evasive': {
        name: _('evasive'),
        desc: _('dodge attacks more effectively'),
        notify: _("learned to be where they're not")
      },
      'precise': {
        name: _('precise'),
        desc: _('land blows more often'),
        notify: _('learned to predict their movement')
      },
      'scout': {
        name: _('scout'),
        desc: _('see farther'),
        notify: _('learned to look ahead')
      },
      'stealthy': {
        name: _('stealthy'),
        desc: _('better avoid conflict in the wild'),
        notify: _('learned how not to be seen')
      },
      'gastronome': {
        name: _('gastronome'),
        desc: _('restore more health when eating'),
        notify: _('learned to make the most of food')
      }
    },

    options: {
      state: null,
      debug: false,
      log: false,
      dropbox: false,
      speed: 1
    },

    init: function(options) {
      this.options = $.extend(
        this.options,
        options
      );
      this._debug = this.options.debug;
      this._log = this.options.log;

      //._log = Check for HTML5 support
      if(!Engine.browserValid()) {
        window.location = 'browserWarning.html';
      }

      Engine.disableSelection();

      if(this.options.state != null) {
        window.State = this.options.state;
      } else {
        Engine.loadGame();
      }

      // start loading music and events early
      for (var key in AudioLibrary) {
        if (
          key.toString().indexOf('MUSIC_') > -1 ||
          key.toString().indexOf('EVENT_') > -1) {
            AudioEngine.loadAudioFile(AudioLibrary[key]);
          }
      }

      Engine._menu = Engine.buildMenu();
      $('#menuBtn').text(_('menu')).off('click').on('click', function() {
        Engine.openMenu();
      });
      $('#logBtn').text(_('log'));

      //subscribe to stateUpdates
      $.Dispatch('stateUpdate').subscribe(Engine.handleStateUpdates);

      $SM.init();
      AudioEngine.init();
      Notifications.init();
      Events.init();
      Room.init();

      if(typeof $SM.get('stores.wood') != 'undefined') {
        Outside.init();
      }
      if($SM.get('stores.compass', true) > 0) {
        Path.init();
      }
      if ($SM.get('features.location.fabricator')) {
        Fabricator.init();
      }
      if($SM.get('features.location.spaceShip')) {
        Ship.init();
      }

      if($SM.get('config.lightsOff', true)){
        Engine.turnLightsOff();
      }

      var savedSpeed = Number($SM.get('config.gameSpeed'));
      Engine.setSpeed(Engine.SPEEDS.indexOf(savedSpeed) >= 0 ? savedSpeed : 1, true);

      Engine.toggleVolume(Boolean($SM.get('config.soundOn')));
      if(!AudioEngine.isAudioContextRunning()){
        document.addEventListener('click', Engine.resumeAudioContext, true);
      }

      Engine.saveLanguage();
      Engine.travelTo(Room);

      setTimeout(notifyAboutSound, 3000);
    },

    resumeAudioContext: function () {
      AudioEngine.tryResumingAudioContext();

      // turn on music!
      AudioEngine.setMasterVolume($SM.get('config.soundOn') ? 1.0 : 0.0, 0);

      document.removeEventListener('click', Engine.resumeAudioContext);
    },

    browserValid: function() {
      return ( location.search.indexOf( 'ignorebrowser=true' ) >= 0 || ( typeof Storage != 'undefined' && !oldIE ) );
    },

    saveGame: function() {
      if(typeof Storage != 'undefined' && localStorage) {
        if(Engine._saveTimer != null) {
          clearTimeout(Engine._saveTimer);
        }
        if(typeof Engine._lastNotify == 'undefined' || Date.now() - Engine._lastNotify > Engine.SAVE_DISPLAY){
          var notify = $('#saveNotify');
          notify.text(_('saved.')).addClass('show');
          window.clearTimeout(Engine._saveNotifyTimer);
          Engine._saveNotifyTimer = window.setTimeout(function() {
            notify.removeClass('show');
          }, 900);
          Engine._lastNotify = Date.now();
        }
        localStorage.gameState = JSON.stringify(State);
        if(window.AccountManager) {
          AccountManager.queueSave(localStorage.gameState);
        }
      }
    },

    loadGame: function() {
      try {
        var savedState = JSON.parse(localStorage.gameState);
        if(savedState) {
          State = savedState;
          $SM.updateOldState();
          Engine.log("loaded save!");
        }
      } catch(e) {
        State = {};
        $SM.set('version', Engine.VERSION);
        Engine.event('progress', 'new game');
      }
    },

    exportImport: function() {
      Events.startEvent({
        title: _('Export / Import'),
        scenes: {
          start: {
            text: [
              _('export or import save data, for backing up'),
              _('or migrating computers')
            ],
            buttons: {
              'export': {
                text: _('export'),
                nextScene: {1: 'inputExport'}
              },
              'import': {
                text: _('import'),
                nextScene: {1: 'confirm'}
              },
              'cancel': {
                text: _('cancel'),
                nextScene: 'end'
              }
            }
          },
          'inputExport': {
            text: [_('save this.')],
            textarea: Engine.export64(),
            onLoad: function() { Engine.event('progress', 'export'); },
            readonly: true,
            buttons: {
              'done': {
                text: _('got it'),
                nextScene: 'end',
                onChoose: Engine.disableSelection
              }
            }
          },
          'confirm': {
            text: [
              _('are you sure?'),
              _('if the code is invalid, all data will be lost.'),
              _('this is irreversible.')
            ],
            buttons: {
              'yes': {
                text: _('yes'),
                nextScene: {1: 'inputImport'},
                onChoose: Engine.enableSelection
              },
              'no': {
                text: _('no'),
                nextScene: {1: 'start'}
              }
            }
          },
          'inputImport': {
            text: [_('put the save code here.')],
            textarea: '',
            buttons: {
              'okay': {
                text: _('import'),
                nextScene: 'end',
                onChoose: Engine.import64
              },
              'cancel': {
                text: _('cancel'),
                nextScene: 'end'
              }
            }
          }
        }
      });
    },

    generateExport64: function(){
      var string64 = Base64.encode(localStorage.gameState);
      string64 = string64.replace(/\s/g, '');
      string64 = string64.replace(/\./g, '');
      string64 = string64.replace(/\n/g, '');

      return string64;
    },

    export64: function() {
      Engine.saveGame();
      Engine.enableSelection();
      return Engine.generateExport64();
    },

    import64: function(string64) {
      Engine.event('progress', 'import');
      Engine.disableSelection();
      string64 = string64.replace(/\s/g, '');
      string64 = string64.replace(/\./g, '');
      string64 = string64.replace(/\n/g, '');
      var decodedSave = Base64.decode(string64);
      localStorage.gameState = decodedSave;
      if(window.AccountManager && AccountManager.getCurrent()) {
        AccountManager.replaceCurrentSave(decodedSave).then(function() {
          location.reload();
        }, function() {
          location.reload();
        });
      } else {
        location.reload();
      }
    },

    event: function(cat, act) {
      if(typeof ga === 'function') {
        ga('send', 'event', cat, act);
      }
    },

    confirmDelete: function() {
      Events.startEvent({
        title: _('Restart?'),
        scenes: {
          start: {
            text: [_('restart the game?')],
            buttons: {
              'yes': {
                text: _('yes'),
                nextScene: 'end',
                onChoose: Engine.deleteSave
              },
              'no': {
                text: _('no'),
                nextScene: 'end'
              }
            }
          }
        }
      });
    },

    deleteSave: function(noReload) {
      if(typeof Storage != 'undefined' && localStorage) {
        var prestige = Prestige.get();
        window.State = {};
        try {
          localStorage.removeItem('gameState');
        } catch(e) {}
        Prestige.set(prestige);
        var snapshot = JSON.stringify(State);
        if(window.AccountManager && AccountManager.getCurrent()) {
          AccountManager.replaceCurrentSave(snapshot).then(function() {
            if(!noReload) {
              location.reload();
            }
          }, function() {
            if(!noReload) {
              location.reload();
            }
          });
          return;
        }
      }
      if(!noReload) {
        location.reload();
      }
    },

    getApp: function() {
      Events.startEvent({
        title: _('Get the App'),
        scenes: {
          start: {
            text: [_('bring the room with you.')],
            buttons: {
              'ios': {
                text: _('ios'),
                nextScene: 'end',
                onChoose: function () {
                  window.open('https://itunes.apple.com/app/apple-store/id736683061?pt=2073437&ct=adrproper&mt=8');
                }
              },
              'android': {
                text: _('android'),
                nextScene: 'end',
                onChoose: function() {
                  window.open('https://play.google.com/store/apps/details?id=com.yourcompany.adarkroom');
                }
              },
              'close': {
                text: _('close'),
                nextScene: 'end'
              }
            }
          }
        }
      });
    },

    share: function() {
      Events.startEvent({
        title: _('Share'),
        scenes: {
          start: {
            text: [_('bring your friends.')],
            buttons: {
              'facebook': {
                text: _('facebook'),
                nextScene: 'end',
                onChoose: function() {
                  window.open('https://www.facebook.com/sharer/sharer.php?u=' + Engine.SITE_URL, 'sharer', 'width=626,height=436,location=no,menubar=no,resizable=no,scrollbars=no,status=no,toolbar=no');
                }
              },
              'twitter': {
                text: _('twitter'),
                nextScene: 'end',
                onChoose: function() {
                  window.open('https://twitter.com/intent/tweet?text=A%20Dark%20Room&url=' + Engine.SITE_URL, 'sharer', 'width=660,height=260,location=no,menubar=no,resizable=no,scrollbars=yes,status=no,toolbar=no');
                }
              },
              'reddit': {
                text: _('reddit'),
                nextScene: 'end',
                onChoose: function() {
                  window.open('http://www.reddit.com/submit?url=' + Engine.SITE_URL, 'sharer', 'width=960,height=700,location=no,menubar=no,resizable=no,scrollbars=yes,status=no,toolbar=no');
                }
              },
              'close': {
                text: _('close'),
                nextScene: 'end'
              }
            }
          }
        }
      });
    },

    isLightsOff: function() {
      return $('body').hasClass('lights-off');
    },

    turnLightsOff: function() {
      var on = !Engine.isLightsOff();
      $('body').toggleClass('lights-off', on);
      $('#menuLights').text(on ? _('lights on.') : _('lights off.'));
      $SM.set('config.lightsOff', on, true);
      Engine.saveGame();

      var meta = $('meta[name="theme-color"]');
      if(meta.length) {
        meta.attr('content', on ? '#272823' : '#ffffff');
      }
    },

    getSpeed: function() {
      return Engine.options.speed || 1;
    },

    setSpeed: function(speed, silent) {
      speed = Number(speed);
      if(Engine.SPEEDS.indexOf(speed) < 0) {
        speed = 1;
      }
      Engine.options.speed = speed;
      if(!silent) {
        $SM.set('config.gameSpeed', speed, false);
      }
    },

    openSpeedMenu: function() {
      var list = $('<div class="menuList"></div>');
      $.each(Engine.SPEEDS, function(i, speed) {
        var selected = Engine.getSpeed() === speed;
        $('<button type="button" class="menuItem"></button>')
          .toggleClass('selected', selected)
          .attr('aria-pressed', selected ? 'true' : 'false')
          .text(speed + 'x' + (selected ? ' ✓' : ''))
          .on('click', function() {
            Engine.setSpeed(speed);
            UI.closeSheet();
          })
          .appendTo(list);
      });
      UI.openSheet(_('hyper.'), list);
    },

    // Gets a guid
    getGuid: function() {
      return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
        var r = Math.random()*16|0, v = c == 'x' ? r : (r&0x3|0x8);
        return v.toString(16);
      });
    },

    activeModule: null,

    travelTo: function(module) {
      if(!module || !module.panel) {
        return;
      }
      if(Engine.activeModule == module) {
        return;
      }

      $('#header .tab').removeClass('selected');
      if(module.tab) {
        module.tab.addClass('selected');
        if(module.tab[0] && module.tab[0].scrollIntoView) {
          module.tab[0].scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
      }

      $('.screen').removeClass('active');
      module.panel.addClass('active');

      Engine.activeModule = module;
      Engine.updateChrome(module);

      if(typeof module.onArrival == 'function') {
        module.onArrival(1);
      }
      Notifications.printQueue(module);

      if(document.activeElement && document.activeElement.blur) {
        document.activeElement.blur();
      }
    },

    updateChrome: function(module) {
      var inRun = module == World || module == Space;
      $('body').toggleClass('run-mode', inRun);
      if(module == Space) {
        $('body').addClass('space-mode');
      } else {
        $('body').removeClass('space-mode');
      }
    },

    buildMenu: function() {
      var menu = $('<div class="menuList"></div>');

      function addItem(id, text, handler, danger) {
        return $('<button type="button" class="menuItem"></button>')
          .attr('id', id)
          .text(text)
          .toggleClass('danger', Boolean(danger))
          .on('click', handler)
          .appendTo(menu);
      }

      addItem('menuSound', _('sound on.'), function() {
        Engine.toggleVolume();
      });
      addItem('menuLights', _('lights off.'), function() {
        Engine.turnLightsOff();
      });
      addItem('menuSpeed', _('hyper.'), function() {
        Engine.openSpeedMenu();
      });
      addItem('menuAccounts', _('account management'), function() {
        UI.closeSheet();
        AccountManager.openManager();
      });

      if(typeof langs != 'undefined') {
        addItem('menuLanguage', _('language.'), function() {
          Engine.openLanguageMenu();
        });
      }

      addItem('menuSave', _('save.'), function() {
        UI.closeSheet();
        Engine.exportImport();
      });
      addItem('menuShare', _('share.'), function() {
        UI.closeSheet();
        Engine.share();
      });
      addItem('menuApp', _('get the app.'), function() {
        UI.closeSheet();
        Engine.getApp();
      });
      addItem('menuGithub', _('github.'), function() {
        window.open('https://github.com/doublespeakgames/adarkroom');
      });
      addItem('menuRestart', _('restart.'), function() {
        UI.closeSheet();
        Engine.confirmDelete();
      }, true);

      return menu;
    },

    openMenu: function() {
      $('#menuSound').text($SM.get('config.soundOn') ? _('sound off.') : _('sound on.'));
      $('#menuLights').text(Engine.isLightsOff() ? _('lights on.') : _('lights off.'));
      UI.openSheet(_('menu'), Engine._menu);
    },

    openLanguageMenu: function() {
      var list = $('<div class="menuList"></div>');
      $('<button type="button" class="menuItem"></button>')
        .text(_('english'))
        .on('click', function() { Engine.switchLanguage('en'); })
        .appendTo(list);
      $.each(langs, function(name, display) {
        $('<button type="button" class="menuItem"></button>')
          .text(display)
          .on('click', function() { Engine.switchLanguage(name); })
          .appendTo(list);
      });
      UI.openSheet(_('language'), list);
    },

    log: function(msg) {
      if(this._log) {
        console.log(msg);
      }
    },

    // kept for compatibility with modules that used to position desktop panels
    updateSlider: function() {},
    updateOuterSlider: function() {},
    moveStoresView: function() {},

    getIncomeMsg: function(num, delay) {
      return _("{0} per {1}s", (num > 0 ? "+" : "") + num, delay);
    },

    keyLock: false,
    tabNavigation: true,
    restoreNavigation: false,

    disableSelection: function() {
      document.onselectstart = function(e) {
        return $(e.target).is('textarea, input');
      };
    },

    enableSelection: function() {
      document.onselectstart = function() {
        return true;
      };
    },

    autoSelect: function(selector) {
      $(selector).focus().select();
    },

    handleStateUpdates: function(e){

    },

    switchLanguage: function(lang) {
      if(typeof lang == 'object') {
        lang = $(lang).data('language');
      }
      if(document.location.href.search(/[\?\&]lang=[a-z_]+/) != -1){
        document.location.href = document.location.href.replace( /([\?\&]lang=)([a-z_]+)/gi , "$1"+lang );
      }else{
        document.location.href = document.location.href + ( (document.location.href.search(/\?/) != -1 )?"&":"?") + "lang="+lang;
      }
    },

    saveLanguage: function(){
      var lang = decodeURIComponent((new RegExp('[?|&]lang=' + '([^&;]+?)(&|#|;|$)').exec(location.search)||[,""])[1].replace(/\+/g, '%20'))||null;
      if(lang && typeof Storage != 'undefined' && localStorage) {
        localStorage.lang = lang;
      }
    },

    toggleVolume: function(enabled /* optional */) {
      if (enabled == null) {
        enabled = !$SM.get('config.soundOn');
      }
      if (!enabled) {
        $('#menuSound').text(_('sound on.'));
        $SM.set('config.soundOn', false);
        AudioEngine.setMasterVolume(0.0);
      } else {
        $('#menuSound').text(_('sound off.'));
        $SM.set('config.soundOn', true);
        AudioEngine.setMasterVolume(1.0);
      }
    },

    setInterval: function(callback, interval, skipDouble){
      if( Engine.getSpeed() > 1 && !skipDouble ){
        interval /= Engine.getSpeed();
      }

      return setInterval(callback, interval);
    },

    setTimeout: function(callback, timeout, skipDouble){
      if( Engine.getSpeed() > 1 && !skipDouble ){
        timeout /= Engine.getSpeed();
      }

      return setTimeout(callback, timeout);
    }
  };

  function notifyAboutSound() {
    if ($SM.get('playStats.audioAlertShown')) {
      return;
    }

    // Tell new users that there's sound now!
    $SM.set('playStats.audioAlertShown', true);
    Events.startEvent({
      title: _('Sound Available!'),
      scenes: {
        start: {
          text: [
            _('ears flooded with new sensations.'),
            _('perhaps silence is safer?')
          ],
          buttons: {
            'yes': {
              text: _('enable audio'),
              nextScene: 'end',
              onChoose: () => Engine.toggleVolume(true)
            },
            'no': {
              text: _('disable audio'),
              nextScene: 'end',
              onChoose: () => Engine.toggleVolume(false)
            }
          }
        }
      }
    });
  }

})();

//create jQuery Callbacks() to handle object events
$.Dispatch = function( id ) {
  var callbacks, topic = id && Engine.topics[ id ];
  if ( !topic ) {
    callbacks = jQuery.Callbacks();
    topic = {
      publish: callbacks.fire,
      subscribe: callbacks.add,
      unsubscribe: callbacks.remove
    };
    if ( id ) {
      Engine.topics[ id ] = topic;
    }
  }
  return topic;
};

$(function() {
  if(window.AccountManager) {
    AccountManager.boot(function() {
      Engine.init();
    });
  } else {
    Engine.init();
  }
});
