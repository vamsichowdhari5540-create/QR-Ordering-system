const { announceChange } = require('../sockets');

// Tells staff screens to refresh after any request that changed something.
// Done here, once, so a new action can't forget to.
function announceChanges(req, res, next) {
  if (req.method !== 'GET') {
    res.on('finish', () => {
      if (res.statusCode < 400) announceChange();
    });
  }
  next();
}

module.exports = { announceChanges };
