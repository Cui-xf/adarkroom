/**
 * Location tabs for the mobile shell.
 */
var Header = {

	init: function(options) {
		this.options = $.extend(
			this.options,
			options
		);
	},

	options: {}, // Nothing for now

	canTravel: function() {
		return $('#header .tab').length > 1;
	},

	addLocation: function(text, id, module, before) {
		const toAdd = $('<button type="button" role="tab"></button>')
			.attr('id', "location_" + id)
			.addClass('tab')
			.text(text)
			.on('click', function() {
				if(Header.canTravel()) {
					Engine.travelTo(module);
				}
			});

		if(before && $(`#location_${before}`).length > 0) {
			return toAdd.insertBefore(`#location_${before}`);
		}

		return toAdd.appendTo($('#header'));
	}
};
