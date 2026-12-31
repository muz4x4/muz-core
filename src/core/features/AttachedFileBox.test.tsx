// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Core } from '../services';
import { AttachedFileBox } from './AttachedFileBox';
import { CoreContext } from './hooks';

afterEach(cleanup);

it('says so when it is tapped before the file is ready, instead of doing nothing', async () => {
  let arrive = (_: Blob) => {};
  const core = { files: { read: () => new Promise<Blob>((resolve) => { arrive = resolve; }) } } as unknown as Core;
  render(<CoreContext value={core}><AttachedFileBox file={{ file: 'a', name: 'Manual.pdf', type: 'application/pdf', size: 9 }} onChange={vi.fn()} /></CoreContext>);
  expect(screen.queryByText('Getting it ready…')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Manual/ }));
  expect(screen.getByText('Getting it ready…')).toBeTruthy();
  arrive(new Blob(['contents']));
  expect(await screen.findByText('It’s ready. Tap it again to open it.')).toBeTruthy();
});
