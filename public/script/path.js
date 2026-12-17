var Path = {
	DEFAULT_BAG_SPACE: 10,
	_STORES_OFFSET: 0,
	// Everything not in this list weighs 1
	Weight: {
		'bone spear': 2,
		'iron sword': 3,
		'steel sword': 5,
		'rifle': 5,
		'bullets': 0.1,
		'energy cell': 0.2,
		'laser rifle': 5,
    'plasma rifle': 5,
		'bolas': 0.5,
	},
		
	name: 'Path',
	options: {}, // Nuthin'
	init: function(options) {
		this.options = $.extend(
			this.options,
			options
		);
		
		// Init the World
		World.init();

		// Create the path tab
		this.tab = Header.addLocation(_("A Dusty Path"), "path", Path);

		// Create the Path panel
		this.panel = $('<div>').attr('id', "pathPanel")
			.addClass('screen')
			.appendTo('#locationSlider');

		// Add the outfitting area
		var outfitting = $('<section class="card" id="outfitting"></section>').appendTo(this.panel);
		var outfitHead = $('<div class="cardHead"></div>').appendTo(outfitting);
		$('<h2 class="cardTitle"></h2>').text(_('supplies:')).appendTo(outfitHead);
		$('<div id="bagspace"></div>').appendTo(outfitHead);

		// Perks
		var perks = $('<section class="card" id="perks"></section>').appendTo(this.panel);
		var perksHead = $('<div class="cardHead"></div>').appendTo(perks);
		$('<h2 class="cardTitle"></h2>').text(_('perks')).appendTo(perksHead);

		// Add the embark button
		var actions = $('<div class="actionRow"></div>').appendTo(this.panel);
		new Button.Button({
			id: 'embarkButton',
			text: _("embark"),
			click: Path.embark,
			cooldown: World.DEATH_COOLDOWN
		}).appendTo(actions);

		Path.outfit = $SM.get('outfit');

		//subscribe to stateUpdates
		$.Dispatch('stateUpdate').subscribe(Path.handleStateUpdates);
	},
	
	openPath: function() {
		Path.init();
		Engine.event('progress', 'path');
		Notifications.notify(Room, _('the compass points ' + World.dir));
	},
	
	getWeight: function(thing) {
		var w = Path.Weight[thing];
		if(typeof w != 'number') w = 1;
		
		return w;
	},
	
	getCapacity: function() {
		if($SM.get('stores["cargo drone"]', true) > 0) {
			return Path.DEFAULT_BAG_SPACE + 100;
		} else if($SM.get('stores.convoy', true) > 0) {
			return Path.DEFAULT_BAG_SPACE + 60;
		} else if($SM.get('stores.wagon', true) > 0) {
			return Path.DEFAULT_BAG_SPACE + 30;
		} else if($SM.get('stores.rucksack', true) > 0) {
			return Path.DEFAULT_BAG_SPACE + 10;
		}
		return Path.DEFAULT_BAG_SPACE;
	},
	
	getFreeSpace: function() {
		var num = 0;
		if(Path.outfit) {
			for(var k in Path.outfit) {
				var n = Path.outfit[k];
				if(isNaN(n)) {
					// No idea how this happens, but I will fix it here!
					Path.outfit[k] = n = 0;
				}
				num += n * Path.getWeight(k);
			}
		}
		return Path.getCapacity() - num;
	},
	
	updatePerks: function(ignoreStores) {
		var perks = $('#perks');
		if(perks.length === 0) return;

		var hasPerks = false;
		for(var k in $SM.get('character.perks')) {
			var id = 'perk_' + k.replace(/ /g, '-');
			var r = $('#' + id);
			if($SM.get('character.perks["'+k+'"]')) {
				hasPerks = true;
				if(r.length === 0) {
					r = $('<div>').attr('id', id).addClass('perkRow').appendTo(perks);
					$('<div class="perkName"></div>').text(_(k)).appendTo(r);
					$('<div class="perkDesc"></div>').text(Engine.Perks[k] ? Engine.Perks[k].desc : '').appendTo(r);
				}
			} else if(r.length > 0) {
				r.remove();
			}
		}

		perks.css('display', hasPerks ? '' : 'none');
	},
	
	updateOutfitting: function() {
		var outfit = $('#outfitting');
		if(outfit.length === 0) return;

		if(!Path.outfit) {
			Path.outfit = {};
		}

		// Add the armour row
		var armour = _("none");
		if($SM.get('stores["kinetic armour"]', true) > 0)
			armour = _("kinetic");
		else if($SM.get('stores["s armour"]', true) > 0)
			armour = _("steel");
		else if($SM.get('stores["i armour"]', true) > 0)
			armour = _("iron");
		else if($SM.get('stores["l armour"]', true) > 0)
			armour = _("leather");

		var aRow = $('#armourRow');
		if(aRow.length === 0) {
			aRow = $('<div class="outfitRow" id="armourRow"></div>').appendTo(outfit);
			var aMain = $('<div class="outfitMain"></div>').appendTo(aRow);
			$('<div class="outfitName"></div>').text(_('armour')).appendTo(aMain);
			$('<div class="outfitInfo"></div>').appendTo(aMain);
			$('<div class="outfitCount"></div>').text(armour).appendTo(aRow);
		} else {
			aRow.children('.outfitCount').text(armour);
		}

		// Add the water row
		var wRow = $('#waterRow');
		if(wRow.length === 0) {
			wRow = $('<div class="outfitRow" id="waterRow"></div>').insertAfter(aRow);
			var wMain = $('<div class="outfitMain"></div>').appendTo(wRow);
			$('<div class="outfitName"></div>').text(_('water')).appendTo(wMain);
			$('<div class="outfitInfo"></div>').appendTo(wMain);
			$('<div class="outfitCount"></div>').text(World.getMaxWater()).appendTo(wRow);
		} else {
			wRow.children('.outfitCount').text(World.getMaxWater());
		}

		var space = Path.getFreeSpace();
		var currentBagCapacity = 0;
		// Add the non-craftables to the craftables
		var carryable = $.extend({
			'cured meat': { type: 'tool', desc: _('restores') + ' ' + World.MEAT_HEAL + ' ' + _('hp') },
			'bullets': { type: 'tool', desc: _('use with rifle') },
			'grenade': {type: 'weapon' },
			'bolas': {type: 'weapon' },
			'laser rifle': {type: 'weapon' },
			'energy cell': {type: 'tool', desc: _('emits a soft red glow') },
			'bayonet': {type: 'weapon' },
			'charm': {type: 'tool'},
			'alien alloy': { type: 'tool' },
			'medicine': {type: 'tool', desc: _('restores') + ' ' + World.MEDS_HEAL + ' ' + _('hp') }
		}, Room.Craftables, Fabricator.Craftables);

		for(var k in carryable) {
			var lk = _(k);
			var store = carryable[k];
			var have = $SM.get('stores["'+k+'"]');
			var num = Path.outfit[k];
			num = typeof num == 'number' ? num : 0;
			if (have !== undefined) {
				if (have < num) {
					num = have;
					Path.outfit[k] = num;
				}
				$SM.set('outfit["'+k+'"]', num, true);
			}

			var row = $('div#outfit_row_' + k.replace(/ /g, '-'), outfit);
			if((store.type == 'tool' || store.type == 'weapon') && have > 0) {
				currentBagCapacity += num * Path.getWeight(k);
				if(row.length === 0) {
					row = Path.createOutfittingRow(k, num, store);
					var curPrev = null;
					outfit.children('.outfitRow').each(function() {
						var child = $(this);
						if(child.attr('id').indexOf('outfit_row_') === 0) {
							var cName = child.children('.outfitMain').children('.outfitName').text();
							if(cName < lk) {
								curPrev = child.attr('id');
							}
						}
					});
					if(curPrev == null) {
						row.insertAfter(wRow);
					} else {
						row.insertAfter(outfit.find('#' + curPrev));
					}
				}
				Path.updateOutfitRow(row, k, store, num, have, space);
			} else if(have === 0 && row.length > 0) {
				row.remove();
			}
		}

		Path.updateBagSpace(currentBagCapacity);
	},

	updateBagSpace: function(currentBagCapacity) {
		// Update bagspace
		$('#bagspace').text(_('free {0}/{1}', Math.floor(Path.getCapacity() - currentBagCapacity) , Path.getCapacity()));

		if(Path.outfit['cured meat'] > 0) {
			Button.setDisabled($('#embarkButton'), false);
		} else {
			Button.setDisabled($('#embarkButton'), true);
		}

	},
	
	createOutfittingRow: function(key, num, store) {
		if(!store.name) store.name = _(key);

		var row = $('<div>')
			.attr('id', 'outfit_row_' + key.replace(/ /g, '-'))
			.addClass('outfitRow')
			.attr('key', key);

		var main = $('<div class="outfitMain"></div>').appendTo(row);
		$('<div class="outfitName"></div>').text(store.name).appendTo(main);
		$('<div class="outfitInfo"></div>').appendTo(main);

		var stepper = UI.stepper({
			value: num,
			ten: true,
			canDecrease: num <= 0,
			canIncrease: false,
			onChange: function(delta) {
				Path.changeSupply(key, delta);
			}
		});
		stepper.appendTo(row);

		row.data('stepper', stepper);
		return row;
	},

	updateOutfitRow: function(row, key, store, num, have, space) {
		var weight = Path.getWeight(key);
		var info = [];

		if(store.type == 'weapon') {
			info.push(_('damage') + ' ' + World.getDamage(key));
		} else if(store.type == 'tool' && store.desc && store.desc != "undefined") {
			info.push(store.desc);
		}
		info.push(_('weight') + ' ' + weight);
		info.push(_('available') + ' ' + (have - num));

		row.children('.outfitMain').children('.outfitInfo').text(info.join(' · '));

		var stepper = row.data('stepper');
		if(stepper) {
			stepper.setValue(num);
			stepper.setDisabled(num <= 0, num >= have || space < weight);
		}
	},

	changeSupply: function(supply, delta) {
		var cur = Path.outfit[supply];
		cur = typeof cur == 'number' ? cur : 0;

		if(delta > 0) {
			var free = Path.getFreeSpace();
			var weight = Path.getWeight(supply);
			var have = $SM.get('stores["'+supply+'"]', true);
			var maxExtraByWeight = Math.floor(free / weight);
			var maxExtraByStore = have - cur;
			var amount = Math.min(delta, maxExtraByWeight, maxExtraByStore);
			if(amount > 0) {
				Path.outfit[supply] = cur + amount;
				$SM.set('outfit["'+supply+'"]', Path.outfit[supply]);
				Path.updateOutfitting();
			}
		} else if(delta < 0 && cur > 0) {
			Path.outfit[supply] = Math.max(0, cur + delta);
			$SM.set('outfit["'+supply+'"]', Path.outfit[supply]);
			Path.updateOutfitting();
		}
	},
	
	onArrival: function(transition_diff) {
		Path.setTitle();
		Path.updateOutfitting();
		Path.updatePerks(true);

		AudioEngine.playBackgroundMusic(AudioLibrary.MUSIC_DUSTY_PATH);
	},
	
	setTitle: function() {
		document.title = _('A Dusty Path');
	},
	
	embark: function() {
		for(var k in Path.outfit) {
			$SM.add('stores["'+k+'"]', -Path.outfit[k]);
		}
		Engine.travelTo(World);
		AudioEngine.playSound(AudioLibrary.EMBARK);
	},
	
	handleStateUpdates: function(e){
		if(e.category == 'character' && e.stateName.indexOf('character.perks') === 0 && Engine.activeModule == Path){
			Path.updatePerks();
		} else if(e.category == 'income' && Engine.activeModule == Path){
			Path.updateOutfitting();
		}
	}
};
