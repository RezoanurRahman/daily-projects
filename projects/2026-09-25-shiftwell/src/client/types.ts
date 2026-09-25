export const SHIFT_STATUSES = ["open", "covered", "in-progress", "complete"] as const;

export type ShiftStatus = (typeof SHIFT_STATUSES)[number];

export type StatusFilter = "all" | ShiftStatus;

export interface ShiftAssignment {
  volunteerId: string;
  volunteerName?: string;
  assignedAt?: string;
}

export interface Shift {
  id: string;
  title: string;
  date: string;
  startTime: string;
  endTime: string;
  location: string;
  needed: number;
  notes?: string;
  status: ShiftStatus;
  assignments: ShiftAssignment[];
  assignedCount: number;
}

export interface Volunteer {
  id: string;
  name: string;
  email?: string;
  role?: string;
  phone?: string;
  notes?: string;
  shiftsCompleted?: number;
}

export interface ActivityEntry {
  id: string;
  message: string;
  kind?: string;
  at?: string;
  shiftId?: string;
  shiftTitle?: string;
  volunteerName?: string;
}

export interface Summary {
  upcomingShifts: number;
  openShifts: number;
  volunteers: number;
  coveragePercent: number;
  nextShift: Shift | null;
}

export interface CreateShiftInput {
  title: string;
  date: string;
  startTime: string;
  endTime: string;
  location: string;
  needed: number;
  notes?: string;
}

export interface AssignVolunteerInput {
  volunteerId: string;
}

export interface UpdateStatusInput {
  status: ShiftStatus;
}

export interface ShiftsResponse {
  shifts: Shift[];
}

export interface ShiftResponse {
  shift: Shift;
}

export interface VolunteersResponse {
  volunteers: Volunteer[];
}

export interface ActivityResponse {
  activity: ActivityEntry[];
}

export type SummaryResponse = Summary;

export interface ApiErrorBody {
  error?: string;
  message?: string;
}
