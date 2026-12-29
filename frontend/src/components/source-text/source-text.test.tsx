import { render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';

import page from '../../../index.html?raw';
import { SourceText } from './source-text';

test('Korean text inside the English page is marked, other text is not', () => {
  render(
    <p>
      <SourceText text="Rust 2.0 출시" />
      <SourceText text="Rust 2.0 released" />
    </p>,
  );
  expect(screen.getByText('Rust 2.0 출시')).toHaveAttribute('lang', 'ko');
  expect(screen.getByText('Rust 2.0 released')).not.toHaveAttribute('lang');
});

test('the page declares English, the language of its own text', () => {
  expect(page).toContain('<html lang="en">');
});
