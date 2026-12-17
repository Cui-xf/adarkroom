/**
 * Module that registers spaaaaaaaaace!
 */
var Space = {	
	SHIP_SPEED: 3,
	BASE_ASTEROID_DELAY: 500,
	BASE_ASTEROID_SPEED: 1500,
	FTB_SPEED: 60000,
	STAR_WIDTH: 3000,
	STAR_HEIGHT: 3000,
	NUM_STARS: 200,
	STAR_SPEED: 60000,
	FRAME_DELAY: 100,
	stars: null,
	backStars: null,
	ship: null,
	lastMove: null,
	done: false,
	shipX: null,
	shipY: null,
	
	hull: 0,
	
	name: "Space",
	init: function(options) {
		this.options = $.extend(
			this.options,
			options
		);
		
		// Create the Space panel
		this.panel = $('<div>').attr('id', "spacePanel")
			.addClass('screen')
			.appendTo('#locationSlider');

		// The field is both the viewport and the steering surface
		Space.field = $('<div id="spaceField"></div>').appendTo(this.panel);
		Space.ship = $('<div>').text("@").attr('id', 'ship').appendTo(Space.field);

		// Create the hull display
		var h = $('<div>').attr('id', 'hullRemaining').appendTo(this.panel);
		$('<span class="row_key"></span>').text(_('hull: ')).appendTo(h);
		$('<span class="row_val"></span>').text('0/0').appendTo(h);

		$('<div id="spaceHint"></div>')
			.text(_('drag to steer'))
			.appendTo(this.panel);

		Space.bindControls();

		//subscribe to stateUpdates
		$.Dispatch('stateUpdate').subscribe(Space.handleStateUpdates);
	},

	bindControls: function() {
		var field = Space.field && Space.field[0];
		if(!field || field.dataset.bound === 'true') return;
		field.dataset.bound = 'true';

		var dragging = false;

		function move(e) {
			if(!dragging || Space.done) return;
			var rect = field.getBoundingClientRect();
			var x = e.clientX - rect.left;
			var y = e.clientY - rect.top - 54;
			Space.setTarget(x, y);
		}

		field.addEventListener('pointerdown', function(e) {
			dragging = true;
			try { field.setPointerCapture(e.pointerId); } catch(err) {}
			move(e);
			e.preventDefault();
		}, { passive: false });

		field.addEventListener('pointermove', move, { passive: false });

		field.addEventListener('pointerup', function() {
			dragging = false;
			Space.stopShip();
		});

		field.addEventListener('pointercancel', function() {
			dragging = false;
			Space.stopShip();
		});
	},

	getFieldSize: function() {
		var el = Space.field && Space.field[0];
		return {
			w: (el && el.clientWidth) || window.innerWidth || 360,
			h: (el && el.clientHeight) || window.innerHeight || 640
		};
	},

	setTarget: function(x, y) {
		var size = Space.getFieldSize();
		var pad = 18;
		Space.targetX = Math.max(pad, Math.min(size.w - pad, x));
		Space.targetY = Math.max(pad, Math.min(size.h - pad, y));
	},

	stopShip: function() {
		Space.targetX = Space.shipX;
		Space.targetY = Space.shipY;
	},

	setShipPos: function(x, y) {
		var size = Space.getFieldSize();
		var pad = 18;
		x = Math.max(pad, Math.min(size.w - pad, x));
		y = Math.max(pad, Math.min(size.h - pad, y));

		Space.shipX = x;
		Space.shipY = y;
		Space.ship.css({ left: x + 'px', top: y + 'px' });
	},

	moveShip: function() {
		if(Space.done || typeof Space.targetX != 'number') return;
		var dx = Space.targetX - Space.shipX;
		var dy = Space.targetY - Space.shipY;
		var dist = Math.sqrt(dx * dx + dy * dy);
		if(dist < 0.5) return;

		var step = Space.getSpeed();
		if(step >= dist) {
			Space.setShipPos(Space.targetX, Space.targetY);
		} else {
			Space.setShipPos(
				Space.shipX + (dx / dist) * step,
				Space.shipY + (dy / dist) * step
			);
		}
	},

	centerShip: function() {
		var size = Space.getFieldSize();
		Space.setShipPos(size.w / 2, size.h * 0.72);
		Space.setTarget(size.w / 2, size.h * 0.72);
	},
	
	options: {}, // Nothing for now
	
	onArrival: function() {
		Space.done = false;
		Engine.keyLock = false;
		Space.hull = Ship.getMaxHull();
		Space.altitude = 0;
		Space.setTitle();
		AudioEngine.playBackgroundMusic(AudioLibrary.MUSIC_SPACE);
		Space.updateHull();

		Space.field.find('.asteroid').remove();
		Space.field.append(Space.ship);
		Space.centerShip();

		var size = Space.getFieldSize();
		if(size.w <= 0 || size.h <= 0) {
			setTimeout(function() {
				Space.centerShip();
				Space.startAscent();
			}, 50);
		} else {
			Space.startAscent();
		}

		clearInterval(Space._shipTimer);
		Space._shipTimer = setInterval(Space.moveShip, 33);

		clearInterval(Space._volumeTimer);
		Space._volumeTimer = setInterval(Space.lowerVolume, 1000);
	},
	
	setTitle: function() {
		if(Engine.activeModule == this) {
			var t;
			if(Space.altitude < 10) {
				t = _("Troposphere");
			} else if(Space.altitude < 20) {
				t = _("Stratosphere");
			} else if(Space.altitude < 30) {
				t = _("Mesosphere");
			} else if(Space.altitude < 45) {
				t = _("Thermosphere");
			} else if(Space.altitude < 60){
				t = _("Exosphere");
			} else {
				t = _("Space");
			}
			document.title = t;
		}
	},
	
	getSpeed: function() {
		return Space.SHIP_SPEED + ($SM.get('game.spaceShip.thrusters', true) || 0);
	},
	
	updateHull: function() {
		$('div#hullRemaining .row_val', Space.panel).text(Space.hull + '/' + Ship.getMaxHull());
	},

	createAsteroid: function(noNext) {
		if(Space.done) return;

		var r = Math.random();
		var c;
		if(r < 0.2)
			c = '#';
		else if(r < 0.4)
			c = '$';
		else if(r < 0.6)
			c = '%';
		else if(r < 0.8)
			c = '&';
		else
			c = 'H';

		var size = Space.getFieldSize();
		var x = Math.floor(Math.random() * Math.max(1, size.w - 50)) + 25;
		var a = $('<div>').addClass('asteroid').text(c).appendTo(Space.field).css({ left: x + 'px', top: '-40px' });
		var width = a.outerWidth() || 24;
		var height = a.outerHeight() || 30;

		a.data({
			xMin: x,
			xMax: x + width,
			height: height
		});

		a.animate({
			top: (size.h + 40) + 'px'
		}, {
			duration: Space.BASE_ASTEROID_SPEED - Math.floor(Math.random() * (Space.BASE_ASTEROID_SPEED * 0.65)),
			easing: 'linear',
			progress: function() {
				// Collision detection
				var t = $(this);
				if(t.data('xMin') <= Space.shipX && t.data('xMax') >= Space.shipX) {
					var aY = parseFloat(t.css('top'));

					if(aY <= Space.shipY && aY + t.data('height') >= Space.shipY) {
						// Collision
						Engine.log('collision');
						t.remove();
						Space.hull--;
						Space.updateHull();

						// play audio on asteroid hit
						// higher altitudes play higher frequency hits
						var hit = Math.floor(Math.random() * 2);
						if(Space.altitude > 40) {
							hit += 6;
						} else if(Space.altitude > 20) {
							hit += 4;
						} else {
							hit += 1;
						}
						AudioEngine.playSound(AudioLibrary['ASTEROID_HIT_' + hit]);

						if(Space.hull === 0) {
							Space.crash();
						}
					}
				}
			},
			complete: function() {
				$(this).remove();
			}
		});

		if(!noNext) {
			// Harder
			if(Space.altitude > 10) {
				Space.createAsteroid(true);
			}

			// HARDER
			if(Space.altitude > 20) {
				Space.createAsteroid(true);
				Space.createAsteroid(true);
			}

			// HAAAAAARDERRRRR!!!!1
			if(Space.altitude > 40) {
				Space.createAsteroid(true);
				Space.createAsteroid(true);
			}

			if(!Space.done) {
				Space._asteroidTimer = Engine.setTimeout(Space.createAsteroid, 1000 - (Space.altitude * 10), true);
			}
		}
	},

	startAscent: function() {
		$('body').addClass('space-mode');
		Space.drawStars();

		clearInterval(Space._timer);
		Space._timer = Engine.setInterval(function() {
			Space.altitude += 1;
			if(Space.altitude % 10 === 0) {
				Space.setTitle();
			}
			if(Space.altitude >= 60) {
				clearInterval(Space._timer);
				Space.endGame();
			}
		}, 1000);

		Space.createAsteroid();
	},

	drawStars: function() {
		Space.field.addClass('starfield');
	},

	crash: function() {
		if(Space.done) return;
		Engine.keyLock = true;
		Space.done = true;
		clearInterval(Space._timer);
		clearInterval(Space._shipTimer);
		clearInterval(Space._volumeTimer);
		clearTimeout(Space._asteroidTimer);
		Space.field.find('.asteroid').remove();

		Engine.event('progress', 'crash');
		AudioEngine.playSound(AudioLibrary.CRASH);

		Engine.setTimeout(function() {
			Engine.travelTo(Ship);
			Button.cooldown($('#liftoffButton'));
			Engine.keyLock = false;
		}, 400, true);
	},
	
	endGame: function() {
		if(Space.done) return;
		Engine.event('progress', 'win');
		Space.done = true;
		clearInterval(Space._timer);
		clearInterval(Space._shipTimer);
		clearInterval(Space._volumeTimer);
		clearTimeout(Space._asteroidTimer);
		clearTimeout(Engine._saveTimer);
		clearTimeout(Outside._popTimeout);
		clearTimeout(Engine._incomeTimeout);
		clearTimeout(Events._eventTimeout);
		clearTimeout(Room._fireTimer);
		clearTimeout(Room._tempTimer);
		for(var j in Room.Craftables) {
			Room.Craftables[j].button = null;
		}
		for(var k in Room.TradeGoods) {
			Room.TradeGoods[k].button = null;
		}
		delete Outside._popTimeout;

		AudioEngine.playBackgroundMusic(AudioLibrary.MUSIC_ENDING);
		$('#hullRemaining', Space.panel).animate({opacity: 0}, 500, 'linear');

		Space.ship.animate({ top: '-100px' }, 1600, 'linear', function() {
			Space.showEnding();
		});
	},

	showEnding: function() {
		Engine.GAME_OVER = true;
		Score.save();
		Prestige.save();

		var overlay = $('<div class="endingOverlay"></div>').appendTo('body');
		var card = $('<div class="endingCard"></div>').appendTo(overlay);

		Space.showExpansionEnding(card).then(function() {
			Space.showEndingOptions(card);
			Engine.options = {};
			Engine.deleteSave(true);
		});
	},

	showExpansionEnding: (container) => {
		return new Promise((resolve) => {
			if (!$SM.get('stores["fleet beacon"]')) {
				resolve();
				return;
			}

			var wrap = $('<div class="outroContainer"></div>').appendTo(container);

			function outro(html, text, delay) {
				setTimeout(function() {
					var el = $('<div class="outro"></div>');
					if(html) {
						el.html(text);
					} else {
						el.text(text);
					}
					el.appendTo(wrap).animate({ opacity: 1 }, 500);
				}, delay);
			}

			outro(true, 'the beacon pulses gently as the ship glides through space.<br>coordinates are locked. nothing to do but wait.', 2000);
			outro(true, 'the beacon glows a solid blue, and then goes dim. the ship slows.<br>gradually, the vast wanderer homefleet comes into view.<br>massive worldships drift unnaturally through clouds of debris, scarred and dead.', 7000);
			outro(false, 'the air is running out.', 14000);
			outro(false, 'the capsule is cold.', 17000);

			setTimeout(function() {
				var btn = new Button.Button({
					id: 'wait-btn',
					text: _('wait'),
					click: function() {
						btn.addClass('disabled');
						wrap.animate({ opacity: 0 }, 3000, 'linear', function() {
							wrap.remove();
							setTimeout(resolve, 500);
						});
					}
				});
				btn.css('opacity', 0).appendTo(wrap).animate({ opacity: 1 }, 500);
			}, 19500);
		});
	},

	showEndingOptions: (container) => {
		var center = $('<div class="centerCont"></div>').appendTo(container);

		$('<div class="endGame"></div>')
			.text(_('score for this game: {0}', Score.calculateScore()))
			.appendTo(center)
			.animate({opacity:1}, 1500);

		$('<div class="endGame"></div>')
			.text(_('total score: {0}', Prestige.get().score))
			.appendTo(center)
			.animate({opacity:1}, 1500);

		$('<button type="button" class="endGameOption"></button>')
			.text(_('restart.'))
			.on('click', function() { Engine.deleteSave(); })
			.css('opacity', 0)
			.appendTo(center)
			.animate({opacity:1}, 1500);

		$('<div class="endGame"></div>')
			.text(_('expanded story. alternate ending. behind the scenes commentary. get the app.'))
			.appendTo(center)
			.animate({opacity:1}, 1500);

		$('<button type="button" class="endGameOption"></button>')
			.text(_('iOS.'))
			.on('click', function() {
				window.open('https://itunes.apple.com/app/apple-store/id736683061?pt=2073437&ct=gameover&mt=8');
			})
			.css('opacity', 0)
			.appendTo(center)
			.animate({opacity:1}, 1500);

		$('<button type="button" class="endGameOption"></button>')
			.text(_('android.'))
			.on('click', function() {
				window.open('https://play.google.com/store/apps/details?id=com.yourcompany.adarkroom');
			})
			.css('opacity', 0)
			.appendTo(center)
			.animate({opacity:1}, 1500);
	},
	
	handleStateUpdates: function(e){
		
	},
	
	lowerVolume: function () {
		if (Space.done) return;
		
		// lower audio as ship gets further into space
		var progress = Space.altitude / 60;
		var newVolume = 1.0 - progress;
		AudioEngine.setBackgroundMusicVolume(newVolume, 0.3);
	}
};
