import { randomUUID } from 'node:crypto';

test('TypeScript tests run in the Node.js environment', () => {
  const id: string = randomUUID();
  expect(id).toHaveLength(36);
  expect(typeof Reflect.get(globalThis, 'window')).toBe('undefined');
});
