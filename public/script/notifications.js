/**
 * Message ticker + full log sheet.
 */
var Notifications = {

	init: function(options) {
		this.options = $.extend(
			this.options,
			options
		);

		this.messages = [];

		$('#logBtn').off('click').on('click', function() {
			Notifications.openLog();
		});
	},

	options: {}, // Nothing for now

	notifyQueue: {},

	// Allow notification to the player
	notify: function(module, text, noQueue) {
		if(typeof text == 'undefined') return;
		if(text.slice(-1) != ".") text += ".";
		if(module != null && Engine.activeModule != module) {
			if(!noQueue) {
				if(typeof this.notifyQueue[module] == 'undefined') {
					this.notifyQueue[module] = [];
				}
				this.notifyQueue[module].push(text);
			}
		} else {
			Notifications.printMessage(text);
		}
		Engine.saveGame();
	},

	clearHidden: function() {
		// Keep the DOM small. The full history lives in this.messages.
		var notes = $('div#notifications .notification');
		if(notes.length > 40) {
			notes.slice(40).remove();
		}
	},

	printMessage: function(t) {
		this.messages.push(t);
		if(this.messages.length > 250) {
			this.messages.shift();
		}

		var text = $('<div class="notification"></div>')
			.css('opacity', '0')
			.text(t)
			.prependTo('div#notifications');
		text.animate({opacity: 1}, 300, 'linear', function() {
			Notifications.clearHidden();
		});
	},

	printQueue: function(module) {
		if(typeof this.notifyQueue[module] != 'undefined') {
			while(this.notifyQueue[module].length > 0) {
				Notifications.printMessage(this.notifyQueue[module].shift());
			}
		}
	},

	openLog: function() {
		var list = $('<div class="logList"></div>');
		if(this.messages.length === 0) {
			$('<div class="logItem"></div>').text(_('the log is empty.')).appendTo(list);
		} else {
			for(var i = this.messages.length - 1; i >= 0; i--) {
				$('<div class="logItem"></div>').text(this.messages[i]).appendTo(list);
			}
		}
		UI.openSheet(_('log'), list);
	}
};
