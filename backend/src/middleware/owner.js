// Every owner API calls this after `authenticate`. The role is read from the database row of the session, never from the request.
const { forbidden } = require('../utils/errors');
module.exports = (req, _res, next) => (req.user && req.user.platformRole === 'owner' ? next() : next(forbidden('Owner access only')));
