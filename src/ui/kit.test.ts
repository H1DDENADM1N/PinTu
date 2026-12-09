// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { segmented, slider } from './kit';

describe('segmented', () => {
  it('点击后立刻呈现选中态并回调', () => {
    const seen: string[] = [];
    const seg = segmented(
      [
        { value: 'png', label: 'PNG' },
        { value: 'jpeg', label: 'JPG' },
      ],
      'png',
      (v) => seen.push(v),
    );
    const [png, jpg] = Array.from(seg.querySelectorAll('button'));
    expect(png.classList.contains('is-active')).toBe(true);
    jpg.click();
    expect(seen).toEqual(['jpeg']);
    expect(jpg.classList.contains('is-active')).toBe(true);
    expect(png.classList.contains('is-active')).toBe(false);
    jpg.click();
    expect(seen).toEqual(['jpeg']);
    seg.setValue('png');
    expect(png.classList.contains('is-active')).toBe(true);
  });

  it('setValue 传入非选项值可清除全部选中态', () => {
    const seg = segmented([{ value: '1' }, { value: '2' }, { value: '3' }], '1', () => {});
    const btns = Array.from(seg.querySelectorAll('button'));
    seg.setValue('' as never);
    expect(btns.every((b) => !b.classList.contains('is-active'))).toBe(true);
    btns[2].click();
    expect(btns[2].classList.contains('is-active')).toBe(true);
  });
});

describe('slider', () => {
  it('input 事件触发 onInput，change 触发 onCommit', () => {
    const inputs: number[] = [];
    const commits: number[] = [];
    const s = slider({ label: '质量', min: 0.4, max: 1, step: 0.01, value: 0.92, format: (v) => `${Math.round(v * 100)}%`, onInput: (v) => inputs.push(v), onCommit: (v) => commits.push(v) });
    const input = s.querySelector('input') as HTMLInputElement;
    input.value = '0.6';
    input.dispatchEvent(new Event('input'));
    expect(inputs).toEqual([0.6]);
    input.value = '0.5';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new Event('change'));
    expect(inputs).toEqual([0.6, 0.5]);
    expect(commits).toEqual([0.5]);
    expect((s.querySelector('.slider__value') as HTMLElement).textContent).toBe('50%');
  });
});
