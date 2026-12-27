import path from 'node:path';
import fc from 'fast-check';
import { Sandbox } from './sandbox';
import type { Message, Window } from './window';

/** Another seed tries other cases. A failure prints the one that it had. */
const seed = Number(process.env.SEED ?? 1);

/** How many cases of a property run at once. */
const lanes = 6;

/** How long a failed case may be made smaller. */
const shrinkTime = 60_000;

/** Defines a test that checks a rule for `runs` random inputs, each in a sandbox of its own. */
export function property<T>(
  name: string,
  { runs, input }: { runs: number; input: fc.Arbitrary<T> },
  check: (box: Sandbox, value: T) => Promise<void>,
): void {
  test(name, async function () {
    this.timeout(shrinkTime + 120_000);
    // fast-check runs the cases of one call one after the other.
    const checks = Array.from({ length: lanes }, (_, lane) =>
      fc.assert(
        fc.asyncProperty(input, async (value) => {
          const box = new Sandbox();
          try {
            await check(box, value);
          } catch (error) {
            throw new Error(`${(error as Error).message}\n${box.story()}`, { cause: error });
          } finally {
            await box.end();
          }
        }),
        {
          seed: seed * 1000 + lane,
          numRuns: Math.ceil(runs / lanes),
          plugins: [fc.interruptAfterTimeLimit(shrinkTime)],
        },
      ),
    );
    // The first failure ends the test. The others would use its time.
    await Promise.all(checks);
  });
}

interface Notification extends Message {
  press: (button?: string) => void;
}

/** Someone who sees the messages of a window and presses a button only when a test says so. */
export class User {
  /** The messages that are shown. Of two with the same text, VS Code keeps the newer one. */
  shown: Notification[] = [];
  /** Also those that are gone. */
  readonly all: Message[] = [];

  constructor(private readonly window: Window) {
    window.answer = (message) =>
      new Promise((resolve) => {
        this.shown.filter(({ text }) => text === message.text).forEach((same) => same.press());
        const notification = {
          ...message,
          press: (button?: string) => {
            this.shown = this.shown.filter((other) => other !== notification);
            resolve(button);
          },
        };
        this.shown.push(notification);
        this.all.push(message);
      });
  }

  get questions(): Notification[] {
    return this.shown.filter(({ buttons }) => buttons.includes('Start'));
  }

  /** The open folders that a text identifies: by the path, or by a name that no other one has. */
  named(text: string, home: string): string[] {
    const open = this.window.openFolders;
    return open.filter((dir) => {
      const name = path.basename(dir);
      const unique = open.filter((other) => path.basename(other) === name).length === 1;
      const withoutPaths = text.replaceAll(/\S*\/\S*/g, ' ');
      return mentions(text, dir) || mentions(text, dir.replace(home, '~')) || (unique && mentions(withoutPaths, name));
    });
  }
}

/** Whether a text has a path or a name, and not only a longer one that begins with it. */
export function mentions(text: string, part: string): boolean {
  return text.split(part).some((rest, i) => i > 0 && /^($|[\s,.:;"'`)])/.test(rest));
}
