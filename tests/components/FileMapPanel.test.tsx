import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { FileMapPanel } from '../../src/components/results/FileMapPanel';
import { assessIndicators } from '../../src/features/pdf-analysis/assessment/assessIndicators';
import { analyzePdf } from '../../src/features/pdf-analysis/engine/analyzePdf';
import type { FileMap } from '../../src/features/pdf-analysis/types/analysis';
import { getFixture } from '../fixtures/fixtureDefinitions';

async function renderMap(id: string) {
  let map: FileMap | undefined;
  const scan = await analyzePdf(getFixture(id).build(), {
    sha256: 'a'.repeat(64),
    onFileMap: (value) => {
      map = value;
    },
  });
  const { interpretations, level } = assessIndicators(scan);
  render(
    <FileMapPanel map={map!} interpretations={interpretations} highRisk={level === 'high-risk'} />,
  );
  return userEvent.setup();
}

const marks = (tone: string) => document.querySelectorAll(`.file-map__mark--${tone}`);

describe('FileMapPanel', () => {
  it('marks the dangerous keywords in red and lists where they are', async () => {
    await renderMap('javascript-open-action');
    expect(screen.getByRole('img', { name: /Map of the file/ })).toBeInTheDocument();
    expect(marks('danger')).toHaveLength(3);
    const list = screen.getByRole('list', { name: 'Keywords marked on the map' });
    const fileText = new TextDecoder('latin1').decode(getFixture('javascript-open-action').build());
    const position = fileText.indexOf('/OpenAction').toLocaleString();
    expect(within(list).getByRole('button', { name: /\/OpenAction/ })).toHaveTextContent(
      `at byte ${position}`,
    );
    expect(screen.queryByText(/Not on the map/)).not.toBeInTheDocument();
  });

  it('lets the other marks step back when a keyword is selected', async () => {
    const user = await renderMap('javascript-open-action');
    const button = screen.getByRole('button', { name: /\/OpenAction/ });
    await user.click(button);
    expect(button).toHaveAttribute('aria-pressed', 'true');
    const all = document.querySelectorAll('.file-map__mark').length;
    expect(document.querySelectorAll('.is-dimmed')).toHaveLength(all - 1);
    await user.click(button);
    expect(document.querySelectorAll('.is-dimmed')).toHaveLength(0);
  });

  it('says which keywords have no place on the map', async () => {
    await renderMap('objstm-hidden-javascript');
    expect(marks('danger')).toHaveLength(0);
    expect(screen.getByText(/Not on the map/)).toHaveTextContent('/JavaScript');
  });
});
