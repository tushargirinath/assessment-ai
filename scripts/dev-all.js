const { spawn } = require('child_process');
const path = require('path');

console.log('\x1b[36m[Assessment AI]\x1b[0m Starting full development environment (Next.js + FastAPI)...');

// 1. Start FastAPI service
const aiDir = path.join(__dirname, '..', 'ai-service');
const uvicornCmd = process.platform === 'win32' ? 'python' : 'python3';
const uvicornArgs = ['-m', 'uvicorn', 'main:app', '--host', '127.0.0.1', '--port', '8000', '--reload'];

const aiProcess = spawn(uvicornCmd, uvicornArgs, {
  cwd: aiDir,
  stdio: 'inherit',
  shell: true,
});

aiProcess.on('error', (err) => {
  console.error('\x1b[31m[FastAPI Error]\x1b[0m Failed to start AI service:', err.message);
});

// 2. Start Next.js App
const nextCmd = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
const nextArgs = ['dev'];

const nextProcess = spawn(nextCmd, nextArgs, {
  cwd: path.join(__dirname, '..'),
  stdio: 'inherit',
  shell: true,
});

nextProcess.on('error', (err) => {
  console.error('\x1b[31m[Next.js Error]\x1b[0m Failed to start Next.js dev server:', err.message);
});

// Graceful shutdown
function shutdown() {
  console.log('\n\x1b[36m[Assessment AI]\x1b[0m Shutting down services...');
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', aiProcess.pid, '/f', '/t']);
      spawn('taskkill', ['/pid', nextProcess.pid, '/f', '/t']);
    } else {
      aiProcess.kill('SIGINT');
      nextProcess.kill('SIGINT');
    }
  } catch (e) {
    // ignore shutdown errors
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
