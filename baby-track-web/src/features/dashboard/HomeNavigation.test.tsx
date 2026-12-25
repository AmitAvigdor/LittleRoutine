import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createMockSleepSession, mockBaby, mockSettings, mockUser } from '@/test/mocks';
import { useAppStore } from '@/stores/appStore';
import { useHomeStore } from '@/stores/homeStore';
import { deleteSleepSession, endSleepSession, updateMedicineLogTime, updateSleepSession } from '@/lib/firestore';
import { MedicineView } from '../medical/MedicineView';
import TimelineView from '../stats/TimelineView';
import { EMPTY_STATS_DATA } from '../stats/statsProcessing';
import { useStatsData } from '../stats/useStatsData';
import { useToastStore } from '@/stores/toastStore';
import { DashboardView } from './DashboardView';
import { MoreView } from '../more/MoreView';
import { BottomNav } from '@/components/layout/BottomNav';

vi.mock('@/features/auth/AuthContext', () => ({ useAuth: () => ({ user: mockUser }) }));
vi.mock('@/lib/firestore', () => ({
  deleteSleepSession: vi.fn(), endSleepSession: vi.fn(), updateSleepSession: vi.fn(),
  updateMedicineLogTime: vi.fn(), createCompleteSleepSession: vi.fn(),
}));
vi.mock('../stats/useStatsData', () => ({ useStatsData: vi.fn() }));

function renderHome() {
  render(
    <MemoryRouter initialEntries={['/home']}>
      <Routes>
        <Route path="/home" element={<DashboardView />} />
        <Route path="/more" element={<MoreView />} />
        <Route path="/more/medicine" element={<MedicineView />} />
        <Route path="/timeline" element={<TimelineView />} />
        <Route path="/feed" element={<h1>Feeding hub</h1>} />
      </Routes>
      <BottomNav />
    </MemoryRouter>
  );
  return userEvent.setup();
}

beforeEach(() => {
  useAppStore.getState().reset();
  useToastStore.getState().clearToasts();
  vi.mocked(useStatsData).mockReturnValue({
    data: EMPTY_STATS_DATA, loadMore: vi.fn(), hasMore: false, isLoadingMore: false, loadMoreError: false,
  });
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
  it('puts status before quick log and omits recent activity even with completed sessions', () => {
    useHomeStore.getState().setSleepSessions([createMockSleepSession({ isActive: false })]);
    renderHome();
    const status = screen.getByRole('heading', { name: 'Status' });
    const quickLog = screen.getByRole('heading', { name: 'Quick log' });
    expect(status.compareDocumentPosition(quickLog) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByText('Recent activity')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Undo latest activity' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Timeline' })).toBeInTheDocument();
  });

  it('shows a corrected time on Home and Timeline without adding another dose', async () => {
    const timestamp = new Date('2025-05-05T10:45').toISOString();
    const corrected = new Date('2025-05-05T09:25').toISOString();
    const fields = { babyId: mockBaby.id, userId: mockUser.uid, createdAt: timestamp, updatedAt: timestamp };
    const dose = {
      ...fields, id: 'dose-1', medicineId: 'medicine', timestamp, givenBy: null, notes: null,
    };
    useHomeStore.setState({
      medicines: [{
        ...fields, id: dose.medicineId, name: 'Example', frequency: 'onceDaily', dosage: '1 ml',
        hoursInterval: null, isActive: true, instructions: null, photoUrl: null,
      }],
      medicineLogs: { [dose.medicineId]: [dose] },
    });
    const user = renderHome();
    await user.click(screen.getByText(/Last given: .*10:45 AM/));
    await user.click(screen.getByRole('button', { name: 'Edit last dose time for Example' }));
    fireEvent.change(screen.getByLabelText('Time'), { target: { value: '09:25' } });
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(updateMedicineLogTime).toHaveBeenCalledWith(dose, corrected);
    await user.click(screen.getByRole('link', { name: 'Home' }));
    expect(screen.getByText(/Last given: .*9:25 AM/)).toBeInTheDocument();
    expect(screen.queryByText(/10:45 AM/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Timeline' }));
    expect(screen.getByText('9:25 AM')).toHaveAttribute('datetime', corrected);
    expect(screen.getAllByText('Example')).toHaveLength(1);
  });

  it('keeps editing and confirmed undo on the matching timeline row', async () => {
    const session = createMockSleepSession({ id: 'last-nap' });
    vi.mocked(useStatsData).mockReturnValue({
      data: { ...EMPTY_STATS_DATA, sleepSessions: [session] },
      loadMore: vi.fn(), hasMore: false, isLoadingMore: false, loadMoreError: false,
    });
    const user = renderHome();
    await user.click(screen.getByRole('link', { name: 'Timeline' }));
    await user.click(screen.getByTitle('Quick edit'));
    expect(screen.getByText('Edit Sleep Session')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Undo latest activity' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Nap');
    await user.click(screen.getByRole('button', { name: 'Keep activity' }));
    expect(deleteSleepSession).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Undo latest activity' }));
    await user.click(screen.getByRole('button', { name: 'Yes, undo' }));
    expect(deleteSleepSession).toHaveBeenCalledWith(session.id);
    expect(useToastStore.getState().toasts.at(-1)?.action?.label).toBe('Restore');
  });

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
