import { defineDomain } from '../kernel/domain';

const notYet = (): never => {
  throw new Error('The desk is not there yet.');
};

/** The Terminals view's terminals: which tool, whose project, what they are doing. */
export default defineDomain('desk', {
  setup() {
    return {
      tools: () => [],
      list: () => [],
      open: notYet,
      wake: notYet,
      rename: notYet,
      seen: () => undefined,
      close: notYet,
      closed: () => [],
      reopen: notYet,
      toChat: notYet,
      fromChat: notYet,
      layout: () => null,
      saveLayout: () => undefined,
    };
  },
});
