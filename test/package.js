const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('path');
const { tests } = require('@iobroker/testing');

// Validate the package files
tests.packageFiles(path.join(__dirname, '..'));

describe('Admin tab', () => {
    it('opens the page that is built', () => {
        const { adminUI } = require('../io-package.json').common;
        // admin opens tab_m.html only for "materialize", else tab.html
        const page = adminUI.tab === 'materialize' ? 'tab_m.html' : 'tab.html';
        assert.ok(fs.existsSync(path.join(__dirname, '../src-admin', page)), `src-admin/${page} does not exist`);
    });
});
