// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useSyncExternalStore } from 'react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createStore } from '../services/store';
import { Field } from './controls';

afterEach(cleanup);

/** Saves one after another and shows each only once it has saved, as the app's data does. */
let saved = createStore('');
let waiting: string[] = [];
beforeEach(() => {
  saved = createStore('');
  waiting = [];
});
const change = (value: string) => act(() => saved.set(value));
const saveAll = () => waiting.splice(0).forEach(change);
const keep = (text: string) => void waiting.push(text);
function SlowBox() {
  return <Field label="Title" value={useSyncExternalStore(saved.subscribe, saved.get)} onChange={(event) => keep(event.target.value)} />;
}
const box = () => screen.getByLabelText<HTMLInputElement>('Title');

it('keeps every letter, and the cursor, while saves are still on their way', async () => {
  render(<SlowBox />);
  await userEvent.type(box(), 'abcdef');
  expect(box().value).toBe('abcdef');
  await userEvent.type(box(), 'XYZ', { initialSelectionStart: 2, initialSelectionEnd: 2 });
  expect(box().value).toBe('abXYZcdef');
  expect(box().selectionStart).toBe(5);
  saveAll();
  expect(box().value).toBe('abXYZcdef');
});

it('shows a change made elsewhere, such as Undo, though the user is still in the box', async () => {
  render(<SlowBox />);
  await userEvent.type(box(), 'ab');
  saveAll();
  change('');
  expect(box().value).toBe('');
  await userEvent.type(box(), 'c');
  change('Other');
  expect(box().value).toBe('Other');
});

it('goes back to what is saved when the user leaves with something that couldn’t be', async () => {
  render(<SlowBox />);
  await userEvent.type(box(), 'ab');
  await userEvent.tab();
  expect(box().value).toBe('');
});
