/**
 * Small mobile UI helpers.
 *
 * Everything here is touch-first: sheets slide up from the bottom,
 * steppers support press-and-hold, and no control depends on hover.
 */
var UI = {
	_sheet: null,
	_sheetOnClose: null,

	el: function(tag, className, text) {
		var el = $(document.createElement(tag));
		if(className) el.addClass(className);
		if(typeof text != 'undefined') el.text(text);
		return el;
	},

	node: function(tag, className, text) {
		return UI.el(tag, className, text)[0];
	},

	/**
	 * Open a bottom sheet.
	 *
	 * content may be a string, a DOM node or a jQuery object. A jQuery object
	 * is moved into the sheet; opening it again later works because jQuery
	 * keeps the detached element alive.
	 */
	openSheet: function(title, content, options) {
		UI.closeSheet(true);

		var overlay = $('#sheetOverlay');
		var sheet = $('<div class="sheet" role="dialog" aria-modal="true"></div>');
		var head = $('<div class="sheetHead"></div>').appendTo(sheet);
		$('<div class="sheetTitle"></div>').text(title || '').appendTo(head);
		$('<button type="button" class="iconBtn sheetClose" aria-label="close">×</button>')
			.on('click', function() { UI.closeSheet(); })
			.appendTo(head);

		var body = $('<div class="sheetBody"></div>').appendTo(sheet);
		if(typeof content == 'string') {
			body.html(content);
		} else if(content) {
			body.append(content);
		}

		sheet.appendTo(overlay);
		overlay.addClass('open');
		overlay.off('click.uiSheet').on('click.uiSheet', function(e) {
			if(e.target === overlay[0]) UI.closeSheet();
		});

		requestAnimationFrame(function() {
			sheet.addClass('in');
		});

		UI._sheet = sheet;
		UI._sheetOnClose = options && options.onClose ? options.onClose : null;
		return sheet;
	},

	closeSheet: function(silent) {
		var sheet = UI._sheet;
		var onClose = UI._sheetOnClose;
		UI._sheet = null;
		UI._sheetOnClose = null;

		if(sheet) {
			// detach instead of remove so persistent content (e.g. the engine menu)
			// keeps its event handlers for the next time the sheet is opened
			sheet.detach();
		}
		$('#sheetOverlay').removeClass('open').off('click.uiSheet');

		if(!silent && typeof onClose == 'function') {
			onClose();
		}
	},

	isSheetOpen: function() {
		return $('#sheetOverlay').hasClass('open');
	},

	/**
	 * Render a cost object inside a button.
	 */
	setCost: function(target, cost) {
		var el = $(target);
		var costEl = el.find('.buttonCost').first();
		if(costEl.length === 0) {
			costEl = $('<div class="buttonCost"></div>').appendTo(el);
		}
		costEl.empty();
		if(!cost) return;
		for(var k in cost) {
			$('<span class="costItem"></span>')
				.text(_(k) + ' ' + cost[k])
				.appendTo(costEl);
		}
	},

	/**
	 * A minus / value / plus control.
	 *
	 * opts:
	 *   value        initial number
	 *   canDecrease  initial disabled state for minus
	 *   canIncrease  initial disabled state for plus
	 *   ten          show extra "−10" and "+10" buttons
	 *   onChange(delta)
	 *
	 * The returned jQuery element also has .setValue() and .setDisabled().
	 */
	stepper: function(opts) {
		opts = opts || {};
		var root = $('<div class="stepper"></div>');
		var minus = $('<button type="button" class="stepBtn" aria-label="decrease">−</button>');
		var value = $('<span class="stepVal"></span>').text(opts.value || 0);
		var plus = $('<button type="button" class="stepBtn" aria-label="increase">+</button>');
		var minusTen = null;
		var plusTen = null;

		UI._bindRepeat(minus, function() {
			opts.onChange(-1);
		});
		UI._bindRepeat(plus, function() {
			opts.onChange(1);
		});

		if(opts.ten) {
			minusTen = $('<button type="button" class="stepBtn stepTen" aria-label="decrease by 10">−10</button>');
			UI._bindRepeat(minusTen, function() {
				opts.onChange(-10);
			});
			root.append(minusTen);
		}

		root.append(minus).append(value).append(plus);

		if(opts.ten) {
			plusTen = $('<button type="button" class="stepBtn stepTen" aria-label="increase by 10">+10</button>');
			UI._bindRepeat(plusTen, function() {
				opts.onChange(10);
			});
			root.append(plusTen);
		}

		root.setValue = function(v) {
			value.text(v);
		};
		root.setDisabled = function(dec, inc) {
			minus.prop('disabled', Boolean(dec));
			plus.prop('disabled', Boolean(inc));
			if(minusTen) minusTen.prop('disabled', Boolean(dec));
			if(plusTen) plusTen.prop('disabled', Boolean(inc));
		};
		root.setDisabled(opts.canDecrease, opts.canIncrease);

		return root;
	},

	_bindRepeat: function(btn, fn) {
		var timer = null;
		var interval = null;
		var repeated = false;

		function stop() {
			window.clearTimeout(timer);
			window.clearInterval(interval);
			timer = interval = null;
			btn.removeClass('pressed');
		}

		btn.on('pointerdown', function(e) {
			if(btn.prop('disabled')) return;
			e.preventDefault();
			try { btn[0].setPointerCapture(e.pointerId); } catch(err) {}
			btn.addClass('pressed');
			repeated = false;
			timer = window.setTimeout(function() {
				repeated = true;
				fn();
				interval = window.setInterval(fn, 110);
			}, 350);
		});

		btn.on('pointerup pointercancel', function(e) {
			if(!timer && !interval) return;
			stop();
			if(!repeated) fn();
		});

		btn.on('contextmenu', function(e) {
			e.preventDefault();
		});
	}
};
