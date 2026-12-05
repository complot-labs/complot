import { driverContract } from '../contract.test-suite';
import { createDemoDriver } from '.';

driverContract({
  name: 'demo',
  create: (context) => createDemoDriver(context, { delayMs: 5 }),
  cwd: process.cwd(),
  prompts: { tiny: 'hello', long: 'slow', resume: 'hello again' },
});
