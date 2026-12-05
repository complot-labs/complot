import { driverContract, isRunning } from '../contract.test-suite';
import { createDemoDriver, type DemoDriver } from '.';

// Each demo session starts a real harmless process, so the dispose contract
// is checked against real PIDs.
driverContract({
  name: 'demo',
  create: (context) => createDemoDriver(context, { delayMs: 5, child: true }),
  cwd: process.cwd(),
  prompts: { tiny: 'hello', long: 'slow', resume: 'hello again' },
  processes: (driver) => {
    const pids = (driver as DemoDriver).pids;
    return { started: pids.length, running: pids.filter(isRunning).length };
  },
});
