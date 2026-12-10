// The background app on this computer: mac.js or win.js, which have the same functions.
import * as mac from './mac.js';
import * as win from './win.js';

export default process.platform === 'win32' ? win : mac;
