/**
 * 自动辅助工具
 * - 自动点击「伐木」(gather wood) 与「查看陷阱」(check traps)
 * - 战斗中自动攻击、自动吃药
 * - 只在按钮可用（未处于冷却）时点击，遵守游戏原生冷却
 * - 事件/剧情进行中自动暂停采集，避免干扰
 * - 左下角浮动面板可随时开关，状态保存在 localStorage
 */
(function () {
	'use strict';

	var STORAGE = {
		enabled: 'adrAutoHelper.enabled',
		attack: 'adrAutoHelper.attack',
		heal: 'adrAutoHelper.heal'
	};
	var POLL_MS = 500;
	var TARGETS = [
		{ id: 'gatherButton', label: '伐木' },
		{ id: 'trapsButton', label: '查看陷阱' }
	];
	// 回血阈值
	var HEAL_THRESHOLD = 0.5;      // 低于 50% 吃肉
	var MEDS_THRESHOLD = 0.3;      // 低于 30% 优先吃药

	var CSS =
		'#autoHelperPanel {' +
		'  position: fixed; left: 10px; bottom: 10px; z-index: 1000;' +
		'  padding: 8px 10px; min-width: 150px;' +
		'  font-family: Menlo, Consolas, monospace; font-size: 12px;' +
		'  color: #e6e6e6; background: rgba(20, 20, 20, 0.85);' +
		'  border: 1px solid #555; border-radius: 4px;' +
		'  line-height: 1.6; user-select: none;' +
		'}' +
		'#autoHelperPanel .ah-title {' +
		'  font-weight: bold; color: #c8a45c; margin-bottom: 4px;' +
		'}' +
		'#autoHelperPanel .ah-toggle {' +
		'  display: block; width: 100%; margin-bottom: 4px;' +
		'  padding: 2px 6px; cursor: pointer;' +
		'  font: inherit; color: inherit;' +
		'  background: #2d2d2d; border: 1px solid #666; border-radius: 3px;' +
		'}' +
		'#autoHelperPanel .ah-toggle:hover { background: #3a3a3a; }' +
		'#autoHelperPanel .ah-sep {' +
		'  margin: 6px 0 4px; border-top: 1px solid #444;' +
		'}' +
		'#autoHelperPanel .ah-status { color: #8fbf6f; }' +
		'#autoHelperPanel .ah-status.ah-idle { color: #c9a04a; }' +
		'#autoHelperPanel .ah-status.ah-off { color: #888; }' +
		'#autoHelperPanel .ah-status.ah-locked { color: #777; }';

	var Helper = {
		enabled: true,
		autoAttack: true,
		autoHeal: true,
		timer: null,
		toggleEl: null,
		attackToggleEl: null,
		healToggleEl: null,
		combatStatusEl: null,
		statusEls: {},

		init: function () {
			this.enabled = this.readBool(STORAGE.enabled, true);
			this.autoAttack = this.readBool(STORAGE.attack, true);
			this.autoHeal = this.readBool(STORAGE.heal, true);

			this.buildPanel();
			this.render();
			this.timer = setInterval(this.tick.bind(this), POLL_MS);
		},

		readBool: function (key, fallback) {
			try {
				var saved = localStorage.getItem(key);
				if (saved !== null) {
					return saved === '1';
				}
			} catch (e) { /* localStorage 不可用时用默认值 */ }
			return fallback;
		},

		writeBool: function (key, value) {
			try {
				localStorage.setItem(key, value ? '1' : '0');
			} catch (e) { /* ignore */ }
		},

		buildPanel: function () {
			$('<style>').text(CSS).appendTo('head');

			var panel = $('<div>').attr('id', 'autoHelperPanel');
			$('<div>').addClass('ah-title').text('自动辅助').appendTo(panel);

			this.toggleEl = $('<button>')
				.attr('type', 'button')
				.addClass('ah-toggle')
				.click(this.toggle.bind(this))
				.appendTo(panel);

			for (var i = 0; i < TARGETS.length; i++) {
				var t = TARGETS[i];
				var row = $('<div>').addClass('ah-row').appendTo(panel);
				$('<span>').addClass('ah-label').text(t.label + '：').appendTo(row);
				this.statusEls[t.id] = $('<span>').addClass('ah-status').appendTo(row);
			}

			$('<div>').addClass('ah-sep').appendTo(panel);

			this.attackToggleEl = $('<button>')
				.attr('type', 'button')
				.addClass('ah-toggle')
				.click(this.toggleAttack.bind(this))
				.appendTo(panel);

			this.healToggleEl = $('<button>')
				.attr('type', 'button')
				.addClass('ah-toggle')
				.click(this.toggleHeal.bind(this))
				.appendTo(panel);

			var combatRow = $('<div>').addClass('ah-row').appendTo(panel);
			$('<span>').addClass('ah-label').text('战斗：').appendTo(combatRow);
			this.combatStatusEl = $('<span>').addClass('ah-status').text('待机').appendTo(combatRow);

			panel.appendTo('body');
		},

		toggle: function () {
			this.enabled = !this.enabled;
			this.writeBool(STORAGE.enabled, this.enabled);
			this.render();
		},

		toggleAttack: function () {
			this.autoAttack = !this.autoAttack;
			this.writeBool(STORAGE.attack, this.autoAttack);
			this.render();
		},

		toggleHeal: function () {
			this.autoHeal = !this.autoHeal;
			this.writeBool(STORAGE.heal, this.autoHeal);
			this.render();
		},

		render: function () {
			if (this.toggleEl) {
				this.toggleEl.text(this.enabled ? '开启中' : '已暂停');
			}
			if (this.attackToggleEl) {
				this.attackToggleEl.text('自动攻击 [' + (this.autoAttack ? '开' : '关') + ']');
			}
			if (this.healToggleEl) {
				this.healToggleEl.text('自动吃药 [' + (this.autoHeal ? '开' : '关') + ']');
			}
			if (!this.enabled) {
				for (var id in this.statusEls) {
					this.setStatus(this.statusEls[id], '已暂停', 'ah-off');
				}
				this.setStatus(this.combatStatusEl, '已暂停', 'ah-off');
			}
		},

		setStatus: function (el, text, cls) {
			if (el) {
				el.removeClass('ah-idle ah-locked ah-off').addClass(cls || '').text(text);
			}
		},

		setGatherPaused: function (text) {
			for (var id in this.statusEls) {
				this.setStatus(this.statusEls[id], text, 'ah-off');
			}
		},

		// 返回按钮状态：cls 用于显示，ready 表示可以点击
		buttonState: function (id) {
			var btn = $('#' + id);
			if (!btn.length) {
				return { text: '未解锁', cls: 'ah-locked', ready: false };
			}
			if (btn.hasClass('disabled')) {
				return { text: '冷却中', cls: 'ah-idle', ready: false };
			}
			return { text: '就绪', cls: '', ready: true };
		},

		inCombat: function () {
			return typeof Events !== 'undefined' && Events.activeEvent() &&
				$('#wanderer').length > 0 && $('#enemy').length > 0;
		},

		tick: function () {
			if (!this.enabled) {
				return;
			}

			if (this.inCombat()) {
				this.setGatherPaused('战斗中');
				this.setStatus(this.combatStatusEl, this.combatText(), '');
				this.doCombat();
				return;
			}

			this.setStatus(this.combatStatusEl, '待机', '');

			// 事件/剧情进行中不操作采集，避免干扰玩家选择
			if (typeof Events !== 'undefined' && Events.activeEvent()) {
				this.setGatherPaused('事件中暂停');
				return;
			}

			for (var i = 0; i < TARGETS.length; i++) {
				var id = TARGETS[i].id;
				var state = this.buttonState(id);
				this.setStatus(this.statusEls[id], state.text, state.cls);
				if (state.ready) {
					$('#' + id).click();
				}
			}
		},

		doCombat: function () {
			// 已阵亡时不继续操作
			if (typeof World !== 'undefined' && typeof World.health === 'number' && World.health <= 0) {
				return;
			}
			if (this.autoAttack) {
				this.attackAll();
			}
			if (this.autoHeal) {
				this.healIfNeeded();
			}
		},

		// 点击所有可用的、不消耗弹药的武器按钮
		attackAll: function () {
			$('[id^="attack_"]').each(function () {
				if (typeof Events === 'undefined' || !Events.activeEvent()) {
					return false;
				}
				var btn = $(this);
				if (btn.hasClass('disabled')) {
					return;
				}
				var name = btn.attr('id').substring(7).replace(/-/g, ' ');
				var weapon = (typeof World !== 'undefined' && World.Weapons) ? World.Weapons[name] : null;
				if (weapon && weapon.cost) {
					// 默认不使用耗材武器（步枪/等离子/手雷/套索）
					return;
				}
				btn.click();
			});
		},

		combatText: function () {
			if (typeof World === 'undefined' || typeof World.getMaxHealth !== 'function') {
				return '战斗中';
			}
			return '战斗中 ' + Math.round(World.health) + '/' + World.getMaxHealth();
		},

		healIfNeeded: function () {
			if (typeof World === 'undefined' || typeof World.getMaxHealth !== 'function') {
				return;
			}
			var max = World.getMaxHealth();
			var hp = World.health;
			if (!max || hp <= 0 || hp >= max) {
				return;
			}
			var ratio = hp / max;
			var meds = $('#meds');
			var eat = $('#eat');

			// 低血量优先吃药（+20），没药则退回吃肉
			if (ratio <= MEDS_THRESHOLD && meds.length && !meds.hasClass('disabled')) {
				meds.click();
				return;
			}
			if (ratio <= HEAL_THRESHOLD && eat.length && !eat.hasClass('disabled')) {
				eat.click();
			}
		}
	};

	$(function () {
		Helper.init();
	});
})();
