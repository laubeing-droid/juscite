var xmldom = require("../../../@xmldom/xmldom/lib/index.js");
var dom = require("../../../@xmldom/xmldom/lib/dom.js");

function parseFromString(string) {
    var error = null;

    var domParser = new xmldom.DOMParser({
        onError: function(level, message) {
            error = {level: level, message: message};
        }
    });

    var document = domParser.parseFromString(string, 'application/xml');

    if (error === null) {
        return document;
    } else {
        throw new Error(error.level + ": " + error.message);
    }
}

exports.parseFromString = parseFromString;
exports.Node = dom.Node;
