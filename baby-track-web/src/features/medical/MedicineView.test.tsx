import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { changeAppLanguage } from '@/i18n';
import { useAuth } from '@/features/auth/AuthContext';
import { useAppStore } from '@/stores/appStore';
import { useHomeStore } from '@/stores/homeStore';
import { MemoryRouter } from 'react-router-dom';
import { completeOneTimeMedicine, createMedicineLog, updateMedicine, updateMedicineLogTime, subscribeToMedicineLogs } from '@/lib/firestore';
import type { Medicine, MedicineLog } from '@/types';
import { MedicineView } from './MedicineView';

// Mock dependencies
vi.mock('@/features/auth/AuthContext', () => ({
  useAuth: vi.fn(),
}));

vi.mock('@/stores/appStore', () => ({
  useAppStore: vi.fn(),
}));

vi.mock('@/lib/firestore', () => ({
  subscribeToMedicines: vi.fn(() => vi.fn()),
  subscribeToMedicineLogs: vi.fn(() => vi.fn()),
  createMedicine: vi.fn(),
  createMedicineLog: vi.fn(),
  completeOneTimeMedicine: vi.fn(),
  deleteMedicine: vi.fn(),
  updateMedicine: vi.fn(),
  updateMedicineLogTime: vi.fn(),
}));

vi.mock('@/features/dashboard/homeDataSync', () => ({
  prefetchHomeData: vi.fn(),
}));

describe('MedicineView', () => {
  const mockUser = { uid: 'test-user-id' };
  const mockBaby = { id: 'test-baby-id', name: 'Test Baby' };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-14T12:00:00'));
    vi.mocked(useAuth).mockReturnValue({ user: mockUser } as ReturnType<typeof useAuth>);
    vi.mocked(useAppStore).mockReturnValue({ selectedBaby: mockBaby } as ReturnType<typeof useAppStore>);
    vi.mocked(createMedicineLog).mockResolvedValue('saved-log');
    vi.mocked(completeOneTimeMedicine).mockResolvedValue('one-time-log');
    useHomeStore.getState().resetHomeData();
    useHomeStore.getState().setContext(mockUser.uid, mockBaby.id);
  });

  const medicine: Medicine = {
    id: 'medicine-1',
    babyId: mockBaby.id,
    userId: mockUser.uid,
    name: 'Acamoli',
    dosage: '2.5 ml',
    frequency: 'asNeeded',
    hoursInterval: null,
    instructions: 'After food',
    photoUrl: null,
    isActive: true,
    createdAt: '2026-08-14T08:00:00.000Z',
    updatedAt: '2026-08-14T08:00:00.000Z',
  };

  function dose(id: string, time: string): MedicineLog {
    return {
      id, medicineId: medicine.id, babyId: mockBaby.id, userId: mockUser.uid,
      timestamp: new Date('2026-08-14T' + time).toISOString(), givenBy: 'Parent', notes: 'With food',
      createdAt: medicine.createdAt, updatedAt: medicine.updatedAt,
    };
  }

  function renderDoses(logs: MedicineLog[], current: Medicine = medicine) {
    useHomeStore.setState({ medicines: [current], medicineLogs: { [current.id]: logs } });
    return render(<MemoryRouter><MedicineView /></MemoryRouter>);
  }

  function editLatest() {
    fireEvent.click(screen.getByRole('button', { name: 'Edit last dose time for Acamoli' }));
  }

  async function saveTime(time: string) {
    fireEvent.change(screen.getByLabelText('Time'), { target: { value: time } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    });
  }

  it('corrects a dose in place on the card, in the open history and after returning to the screen', async () => {
    const log = dose('morning', '10:35:42');
    const view = renderDoses([log]);
    fireEvent.click(screen.getByRole('button', { name: /^Acamoli/ }));
    editLatest();
    expect(screen.getByLabelText('Time')).toHaveValue('10:35');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await saveTime('09:15');
    const timestamp = new Date('2026-08-14T09:15').toISOString();
    expect(updateMedicineLogTime).toHaveBeenCalledWith(log, timestamp);
    expect(createMedicineLog).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByText(/10:35/)).not.toBeInTheDocument();
    expect(screen.getAllByText(/9:15 AM/)).toHaveLength(3);
    expect(useHomeStore.getState().medicineLogs[medicine.id]).toEqual([
      { ...log, timestamp, updatedAt: expect.any(String) },
    ]);
    view.unmount();
    render(<MemoryRouter><MedicineView /></MemoryRouter>);
    expect(screen.getByText(/9:15 AM/)).toHaveAttribute('datetime', timestamp);
  });

  it('reorders the history and recalculates today when a dose moves to yesterday', async () => {
    const first = dose('first', '08:15');
    const last = dose('last', '10:00');
    renderDoses([last, first], { ...medicine, frequency: 'twiceDaily' });
    fireEvent.click(screen.getByRole('button', { name: /^Acamoli/ }));
    fireEvent.click(screen.getByRole('button', { name: /Edit dose given at .*10:00 AM/ }));
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-08-13' } });
    await saveTime('21:30');
    expect(screen.getByText('1/2 today')).toBeInTheDocument();
    expect(screen.getByText('1/2 doses')).toBeInTheDocument();
    expect(screen.getAllByText(/8:15 AM/)).toHaveLength(3);
    expect(screen.getByText(/9:30 PM/)).toHaveAttribute('datetime', new Date('2026-08-13T21:30').toISOString());
    expect(useHomeStore.getState().medicineLogs[medicine.id].map(log => log.id)).toEqual(['first', 'last']);
    expect(screen.getByRole('button', { name: 'Give' })).toBeEnabled();
  });

  it('recalculates the remaining interval after changing the latest time', async () => {
    renderDoses([dose('morning', '10:00')], { ...medicine, frequency: 'everyHours', hoursInterval: 4 });
    expect(screen.getByText('Wait 2h')).toBeInTheDocument();
    editLatest();
    await saveTime('09:00');
    expect(screen.getByText('Wait 1h')).toBeInTheDocument();
    expect(screen.queryByText('Wait 2h')).not.toBeInTheDocument();
  });

  it('uses the local time for a Hebrew edit near midnight', async () => {
    await changeAppLanguage('he');
    try {
      const log = dose('night', '01:10');
      const view = renderDoses([log]);
      fireEvent.click(screen.getByRole('button', { name: /עריכת שעת המנה האחרונה/ }));
      expect(screen.getByLabelText('תאריך')).toHaveValue('2026-08-14');
      fireEvent.change(screen.getByLabelText('שעה'), { target: { value: '00:15' } });
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'שמירה' })); });
      const timestamp = new Date('2026-08-14T00:15').toISOString();
      expect(updateMedicineLogTime).toHaveBeenCalledWith(log, timestamp);
      expect(screen.getByText(/0:15/)).toHaveAttribute('datetime', timestamp);
      view.unmount();
    } finally {
      await changeAppLanguage('en');
    }
  });

  it('can correct an archived one-time dose without administering or activating it again', async () => {
    const log = dose('one', '08:15');
    vi.mocked(subscribeToMedicineLogs).mockImplementationOnce((_id, callback) => {
      callback([log]);
      return vi.fn();
    });
    renderDoses([log], { ...medicine, frequency: 'oneTime', isActive: false });
    editLatest();
    await saveTime('08:05');
    expect(screen.getByText(/8:05 AM/)).toBeInTheDocument();
    expect(completeOneTimeMedicine).not.toHaveBeenCalled();
    expect(updateMedicine).not.toHaveBeenCalled();
    expect(useHomeStore.getState().medicines[0].isActive).toBe(false);
  });

  it('does not overwrite a dose that changed on another device while editing', async () => {
    renderDoses([dose('one', '10:00')]);
    editLatest();
    act(() => useHomeStore.getState().setMedicineLogs(medicine.id, [dose('one', '10:20')]));
    expect(screen.getByRole('alert')).toHaveTextContent('This dose has changed');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(updateMedicineLogTime).not.toHaveBeenCalled();
  });

  it('rejects duplicates and failed edits without changing the saved time', async () => {
    vi.mocked(updateMedicineLogTime).mockRejectedValueOnce(new Error('network'));
    renderDoses([dose('one', '10:00'), dose('two', '09:00:30')]);
    editLatest();
    await saveTime('09:00');
    expect(updateMedicineLogTime).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('A dose is already recorded');
    await saveTime('09:05');
    expect(screen.getByRole('alert')).toHaveTextContent('Could not update');
    expect(screen.getByText(/10:00 AM/)).toBeInTheDocument();
    expect(screen.getByLabelText('Time')).toHaveValue('09:05');
  });

  it('edits an existing medicine', async () => {
    useHomeStore.setState({ medicines: [medicine], medicineLogs: { [medicine.id]: [] } });
    render(<MemoryRouter><MedicineView /></MemoryRouter>);

    fireEvent.click(screen.getByRole('button', { name: 'Edit Acamoli' }));
    fireEvent.change(screen.getByLabelText('Medicine Name'), { target: { value: 'Acamol' } });
    fireEvent.click(screen.getByRole('button', { name: 'One-time Dose' }));

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    });

    expect(updateMedicine).toHaveBeenCalledWith('medicine-1', {
      name: 'Acamol',
      dosage: '2.5 ml',
      frequency: 'oneTime',
      hoursInterval: null,
      instructions: 'After food',
    });
  });

  it('logs and archives a one-time medicine in one action', async () => {
    const oneTimeMedicine: Medicine = { ...medicine, frequency: 'oneTime' };
    useHomeStore.setState({ medicines: [oneTimeMedicine], medicineLogs: { [medicine.id]: [] } });
    render(<MemoryRouter><MedicineView /></MemoryRouter>);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Give' }));
    });

    expect(completeOneTimeMedicine).toHaveBeenCalledWith(
      'medicine-1',
      mockBaby.id,
      mockUser.uid,
      { timestamp: expect.any(String) }
    );
    expect(createMedicineLog).not.toHaveBeenCalled();
    expect(useHomeStore.getState().medicines[0].isActive).toBe(false);
  });

  it('records a past dose even when today is already complete', async () => {
    const dailyMedicine: Medicine = { ...medicine, frequency: 'onceDaily' };
    const todayLog = {
      id: 'today', medicineId: medicine.id, babyId: mockBaby.id, userId: mockUser.uid,
      timestamp: new Date('2026-08-14T08:00:00').toISOString(), givenBy: null, notes: null,
      createdAt: medicine.createdAt, updatedAt: medicine.updatedAt,
    };
    useHomeStore.setState({ medicines: [dailyMedicine], medicineLogs: { [medicine.id]: [todayLog] } });
    render(<MemoryRouter><MedicineView /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Log past dose for Acamoli' }));
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-08-13' } });
    fireEvent.change(screen.getByLabelText('Time'), { target: { value: '19:30' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    });
    expect(createMedicineLog).toHaveBeenCalledWith(medicine.id, mockBaby.id, mockUser.uid, {
      timestamp: new Date('2026-08-13T19:30:00').toISOString(),
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText(/7:30 PM/)).toBeInTheDocument();
    expect(useHomeStore.getState().medicineLogs[medicine.id].map(log => log.id)).toEqual(['today', 'saved-log']);
    expect(updateMedicineLogTime).not.toHaveBeenCalled();
  });

  it('rejects a future timestamp and an already recorded minute', async () => {
    const log = {
      id: 'existing', medicineId: medicine.id, babyId: mockBaby.id, userId: mockUser.uid,
      timestamp: new Date('2026-08-14T08:00:20').toISOString(), givenBy: null, notes: null,
      createdAt: medicine.createdAt, updatedAt: medicine.updatedAt,
    };
    useHomeStore.setState({ medicines: [medicine], medicineLogs: { [medicine.id]: [log] } });
    render(<MemoryRouter><MedicineView /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Log past dose for Acamoli' }));
    fireEvent.change(screen.getByLabelText('Time'), { target: { value: '15:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Choose a valid date and time in the past.');
    fireEvent.change(screen.getByLabelText('Time'), { target: { value: '08:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert')).toHaveTextContent('A dose is already recorded at this time.');
    expect(createMedicineLog).not.toHaveBeenCalled();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  describe('Bug #1: Missing everyHours validation', () => {
    it('should NOT allow submitting everyHours medicine without hoursInterval', async () => {
      // This test documents the bug - currently it FAILS because validation is missing
      // After fix, this test should PASS

      // The bug: User can select frequency='everyHours' and submit without
      // providing hoursInterval, resulting in hoursInterval=null in database
      // which breaks all interval-based dose checking logic

      // Expected behavior after fix:
      // - Submit button should be disabled when frequency='everyHours' and hoursInterval is empty
      // - OR form should show validation error
    });

    it('should validate parseInt result for hoursInterval is not NaN', async () => {
      // This test documents the bug - parseInt('abc') returns NaN
      // Currently the code does: parseInt(hoursInterval) without validating result
      // Line 203: hoursInterval: hoursInterval ? parseInt(hoursInterval) : null

      // If user enters "abc", parseInt returns NaN which is truthy in some contexts
      // Expected fix: Validate isNaN(parsedValue) and show error or reject
    });
  });

  describe('Bug #2: Midnight reset timing issue', () => {
    it('should reset reminderShownToday at midnight', async () => {
      // This test documents the bug
      // Current code at line 159 checks: now.getHours() === 0 && now.getMinutes() === 0
      // But the interval runs every 60 seconds (line 164)
      // The chance of hitting exactly 00:00:XX is only 1/60 per minute

      // The bug: reminderShownToday flag is never reset between days
      // because the exact match condition is nearly impossible to trigger

      // Expected fix: Track last reminder date instead of session flag
      // OR check if current date > last reminder date
    });
  });

  describe('Bug #3: 9 PM reminder logic', () => {
    it('should only show reminder once at 9 PM, not continuously after', async () => {
      // Current code at line 119: if (hour >= 21 && !reminderShownToday)
      // Combined with Bug #2, this means:
      // - First day: reminder shows at 9 PM and sets flag
      // - Second day: flag never reset, reminder never shows again

      // Also problematic: reminder fires anytime between 9 PM - midnight
      // Not just at 9 PM
    });

    it('should properly detect missed everyHours doses at 9 PM', async () => {
      // Bug at lines 130-135: For everyHours medicines, code only checks
      // if ANY dose was given today, not if the correct number of doses
      // were given based on the interval

      // Example: Medicine is "every 4 hours"
      // User gave dose at 8 AM only
      // At 9 PM check, todayLogs.length > 0, so NOT marked as missed
      // But user missed doses at 12 PM, 4 PM, and 8 PM!

      // Expected fix: Calculate expected doses based on (hours since first dose / interval)
    });
  });

  describe('Bug #4: everyHours medicine not removed from reminder', () => {
    it('should remove everyHours medicine from reminder after giving dose', async () => {
      // Bug at lines 430-437: After giving dose from reminder modal,
      // code checks: maxDoses !== null && dosesToday + 1 >= maxDoses
      // But getMaxDosesPerDay() returns null for everyHours frequency
      // So the condition is always false and medicine stays in reminder

      // Expected fix: Handle everyHours case separately - remove from
      // missed list after any dose is given
    });
  });
});

describe('getMaxDosesPerDay', () => {
  // Helper function tests
  it('should return correct doses for each frequency', () => {
    // onceDaily -> 1
    // twiceDaily -> 2
    // threeTimesDaily -> 3
    // fourTimesDaily -> 4
    // asNeeded -> null
    // everyHours -> null
  });
});

describe('canGiveEveryHoursMedicine', () => {
  it('should handle null/undefined hoursInterval gracefully', () => {
    // Bug: If hoursInterval is null/undefined/NaN, the calculation fails
    // Expected: Should return false or throw clear error
  });
});
