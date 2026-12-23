import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createMockSleepSession, mockBaby, mockSettings, mockUser } from '@/test/mocks';
import { useAppStore } from '@/stores/appStore';
import { useHomeStore } from '@/stores/homeStore';
import { endSleepSession, updateSleepSession } from '@/lib/firestore';
import { DashboardView } from './DashboardView';
import { MoreView } from '../more/MoreView';
import { BottomNav } from '@/components/layout/BottomNav';

vi.mock('@/features/auth/AuthContext', () => ({ useAuth: () => ({ user: mockUser }) }));
vi.mock('@/lib/firestore', () => ({ endSleepSession: vi.fn(), updateSleepSession: vi.fn() }));

function renderHome() {
  render(
    <MemoryRouter initialEntries={['/home']}>
      <Routes>
        <Route path="/home" element={<DashboardView />} />
        <Route path="/more" element={<MoreView />} />
        <Route path="/feed" element={<h1>Feeding hub</h1>} />
      </Routes>
      <BottomNav />
    </MemoryRouter>
  );
  return userEvent.setup();
}

beforeEach(() => {
  useAppStore.getState().reset();
  useAppStore.getState().setBabies([mockBaby]);
  useAppStore.getState().setSettings(mockSettings);
  useHomeStore.getState().resetHomeData();
  useHomeStore.getState().setContext(mockUser.uid, mockBaby.id);
  // jsdom does not implement the native dialog methods.
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
    close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; } },
  });
});

afterEach(() => {
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
  vi.clearAllMocks();
});

describe('Home navigation', () => {
  it('keeps the fallback action available for a profile with no history', async () => {
    const user = renderHome();
    expect(screen.getByRole('button', { name: 'Open Feeding' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Open Feeding' }));
    expect(screen.getByText('Feeding hub')).toBeInTheDocument();
  });

  it('keeps custom quick log actions independent from stars in More', async () => {
    const user = renderHome();
    await user.click(screen.getByRole('button', { name: 'Customize' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.click(dialog.getByRole('button', { name: 'Medicine' }));
    expect(dialog.getByRole('button', { name: 'Save (3/4)' })).toBeDisabled();
    await user.click(dialog.getByRole('button', { name: 'Bottle' }));
    await user.click(dialog.getByRole('button', { name: 'Save (4/4)' }));
    await user.click(screen.getByRole('link', { name: 'More' }));
    await user.click(screen.getByRole('button', { name: 'Add Diary to favorites' }));
    await user.click(screen.getByRole('link', { name: 'Home' }));
    expect(screen.getByRole('link', { name: 'Diary' })).toHaveAttribute('href', '/more/diary');
    expect(screen.getByRole('link', { name: 'Milk Stash' })).toHaveAttribute('href', '/more/milk-stash');
    expect(screen.getByRole('link', { name: 'Bottle' })).toHaveAttribute('href', '/feed?tab=bottle');
  });

  it('does not end a nap on first tap or cancel, and edits the active session independently', async () => {
    const session = createMockSleepSession({ id: 'nap', isActive: true, duration: 0, endTime: null });
    useHomeStore.getState().setSleepSessions([session]);
    const user = renderHome();
    await user.click(screen.getByRole('button', { name: 'End nap' }));
    expect(endSleepSession).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(endSleepSession).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Edit start' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(updateSleepSession).toHaveBeenCalledWith('nap', { startTime: session.startTime });
    expect(endSleepSession).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'End nap' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'End nap' }));
    expect(endSleepSession).toHaveBeenCalledWith('nap', expect.any(String));
  });
});
