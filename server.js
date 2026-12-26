require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');

const app = express();

// ── Security middleware ──────────────────────────────────────
app.use(helmet());
app.use(cors({
  origin: [
    'https://app.doblive.co.uk',
    'https://portal.doblive.co.uk',
    'http://localhost:3000',
    'http://localhost:3001'
  ],
  credentials: true
}));

// ── Rate limiting ────────────────────────────────────────────
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later' }
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: { error: 'Too many auth attempts, please try again later' }
});

app.use(limiter);
app.use(morgan('combined'));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// Stored photos and documents are private: hand out time-limited links, never the raw address
app.use(require('./lib/mediaUrls').mediaUrlMiddleware);


// ── Health check (public — before auth middleware) ───────────
app.get('/health', (req, res) => {
  res.json({ status: 'ok', version: '2.0.2', timestamp: new Date().toISOString() });
});



// ── Routes ───────────────────────────────────────────────────
app.use('/api/users',      require('./routes/users'));
app.use('/api/companies',  require('./routes/companies'));
app.use('/api/sites',      require('./routes/sites'));
app.use('/api/shifts',     require('./routes/shifts'));
app.use('/api/logs',       require('./routes/logs'));
app.use('/api/tasks',      require('./routes/tasks'));
app.use('/api/messages',   require('./routes/messages'));
app.use('/api/documents',  require('./routes/documents'));
app.use('/api/handovers',  require('./routes/handovers'));
app.use('/api/clients',      require('./routes/clients'));
app.use('/api/instructions', require('./routes/instructions'));
app.use('/api/policies',     require('./routes/policies'));
app.use('/api/folders',      require('./routes/folders'));
app.use('/api/patrols',      require('./routes/patrols'));
app.use('/api/patterns',     require('./routes/patterns'));
app.use('/api/rates',        require('./routes/rates'));
app.use('/api/alerts',       require('./routes/alerts'));
app.use('/api/portal',       require('./routes/portal'));
app.use('/api/invite',       require('./routes/invite'));
app.use('/api/report',       require('./routes/report'));
app.use('/api/playbooks',    require('./routes/playbooks'));
app.use('/api/contracts',    require('./routes/contracts'));
app.use('/api/visitors',     require('./routes/visitors'));
app.use('/api/vehicle-watch', require('./routes/vehicle-watch'));
app.use('/api/products',     require('./routes/products'));
app.use('/api/escalation',   require('./routes/escalation'));
app.use('/api/hr',           require('./routes/hr'));
app.use('/api/control',      require('./routes/control'));
app.use('/api/inspections',  require('./routes/inspections'));
app.use('/api/updates',      require('./routes/updates'));
app.use('/api/personnel',    require('./routes/personnel'));
app.use('/api/readiness',    require('./routes/readiness'));
app.use('/api/site-checks',  require('./routes/site-checks'));
app.use('/api/risk-assessments', require('./routes/risk-assessments'));
app.use('/api/controlled-documents', require('./routes/controlled-documents'));
app.use('/api/id-cards', require('./routes/id-cards'));
app.use('/api/site-ai',  require('./routes/site-ai'));
app.use('/api/subcontractors', require('./routes/subcontractors'));
app.use('/api/compliance',   require('./routes/compliance'));
app.use('/api/tenants',      require('./routes/tenants'));
app.use('/api/distribution', require('./routes/distribution'));
app.use('/api/finance',      require('./routes/finance'));
app.use('/api/leave',        require('./routes/leave'));
app.use('/api/onboarding',   require('./routes/onboarding'));

// ── 404 handler ──────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

// ── Error handler ────────────────────────────────────────────
app.use((err, req, res, next) => {
  console.error(err);
  const status = err.status || 500;
  res.status(status).json({ error: err.message || 'Internal server error' });
});

// Hourly check that sends the 1 October and 1 December holiday reminders.
require('./services/leaveReminders').start();

// Five-minute check that texts officers a reminder before a rostered shift.
require('./services/shiftReminders').start();

// Five-minute check for officers on duty whose safety check is overdue.
require('./services/safetyChecks').start();

// Five-minute check that texts officers on duty when the site's next patrol is overdue.
require('./services/patrolAlerts').start();

// Ready to work: emails the directors about screening and licence dates. Off until switched on.
require('./services/readyToWork').start();

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`DOB Live API running on port ${PORT}`));
