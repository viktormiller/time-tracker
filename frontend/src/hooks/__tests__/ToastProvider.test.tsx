import { describe, it, expect } from 'vitest';
import { render, act, screen } from '@testing-library/react';
import { ToastProvider } from '../ToastProvider';
import { useToast } from '../useToast';

describe('ToastProvider performance & behavior', () => {
  it('renders toast messages without re-rendering useToast() consumers', () => {
    let renderCount = 0;
    let trigger!: (msg: string) => void;

    function Consumer() {
      renderCount++;
      const { toast } = useToast();
      trigger = (msg) => toast.success(msg);
      return <div>dashboard</div>;
    }

    render(
      <ToastProvider>
        <Consumer />
      </ToastProvider>
    );

    expect(renderCount).toBe(1);

    act(() => {
      trigger('First toast');
    });
    act(() => {
      trigger('Second toast');
    });

    expect(screen.getByText('First toast')).toBeInTheDocument();
    expect(screen.getByText('Second toast')).toBeInTheDocument();
    // Consumer MUST NOT re-render when toasts appear
    expect(renderCount).toBe(1);
  });
});
