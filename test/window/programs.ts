import fc from 'fast-check';
import type { Sandbox } from './sandbox';

const usage = "echo 'usage: golyze lsp' >&2";

/** What a program does for `lsp --help`, first the ones that a golyze can do. */
const goodChecks = {
  ok: 'exec "$GOLYZE" "$@"',
  'v0.0.4': `${usage}; exit 2`,
  'v0.0.4 with a warning': `echo 'warning: old configuration' >&2; ${usage}; exit 2`,
};
const badChecks = {
  'unknown command': `echo 'golyze: unknown command "lsp"' >&2; exit 2`,
  'exits with 1': 'exit 1',
  'is killed': 'kill -KILL $$',
};
const hangs = {
  hangs: 'exec sleep 30',
  'hangs and ignores SIGTERM': "trap '' TERM; exec sleep 30",
  'is stopped': 'kill -STOP $$; exec sleep 30',
};

/** What it does for `lsp`. */
const goodServes = {
  ok: 'exec "$GOLYZE" lsp',
  'with a warning': 'echo "warning: old configuration" >&2; exec "$GOLYZE" lsp',
};
const badServes = {
  'prints a line first': 'echo "hello from the wrapper"; exec "$GOLYZE" lsp',
  'exits with 0': 'exit 0',
  'exits with 1': 'echo broken >&2; exit 1',
};

const checks: Record<string, string> = { ...goodChecks, ...badChecks, ...hangs };
const serves: Record<string, string> = { ...goodServes, ...badServes, ...hangs };

export interface Program {
  check: string;
  /** Its starts as a server one after the other, the last one for all further starts. */
  serves: string[];
  /** Whether each start leaves a process that keeps the output open. */
  background: boolean;
}

function oneOf(...kinds: object[]): fc.Arbitrary<string> {
  return fc.constantFrom(...kinds.flatMap((kind) => Object.keys(kind)));
}

const background = fc.boolean();
export const goodProgram = fc.record({
  check: oneOf(goodChecks),
  serves: fc.array(oneOf(goodServes), { minLength: 1, maxLength: 2 }),
  background,
});
/** One that never serves. */
export const badProgram: fc.Arbitrary<Program> = fc.oneof(
  fc.record({ check: oneOf(badChecks), serves: fc.constant<string[]>(['ok']), background }),
  fc.record({ check: oneOf(goodChecks), serves: fc.tuple(oneOf(badServes)), background }),
);
export const hangingProgram = fc.record({ check: oneOf(hangs), serves: fc.constant<string[]>(['ok']), background });
export const anyProgram: fc.Arbitrary<Program> = fc.oneof(
  goodProgram,
  badProgram,
  hangingProgram,
  fc.record({
    check: oneOf(goodChecks),
    serves: fc.array(oneOf(goodServes, badServes, hangs), { minLength: 1, maxLength: 3 }),
    background,
  }),
);

export function isGood(program: Program): boolean {
  return program.check in goodChecks && program.serves.every((serve) => serve in goodServes);
}

export function write(box: Sandbox, program: Program): string {
  // Longer than the extension waits for the output of a program that has ended.
  const start = program.background ? 'sleep 10 &\n' : '';
  const cases = program.serves.map((serve, i) => {
    const last = i === program.serves.length - 1;
    return `${last ? '*' : i + 1}) ${serves[serve]};;`;
  });
  return box.program({
    check: start + checks[program.check],
    serve: `${start}echo >> "$0.count"\ncase $(($(wc -l < "$0.count"))) in\n${cases.join('\n')}\nesac`,
  });
}
