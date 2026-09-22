import { HttpClient } from "@angular/common/http";
import { Injectable, inject } from "@angular/core";
import { Observable } from "rxjs";

import {
  ActivityItem,
  Brief,
  CreateBriefInput,
  DeletedBrief,
  UpdateBriefInput,
} from "./briefwell.models";

/** Same-origin base path; the NestJS API is mounted at `/api`. */
export const API_BASE = "/api";

@Injectable({ providedIn: "root" })
export class BriefwellApiService {
  private readonly http = inject(HttpClient);

  listBriefs(): Observable<Brief[]> {
    return this.http.get<Brief[]>(`${API_BASE}/briefs`);
  }

  listActivity(): Observable<ActivityItem[]> {
    return this.http.get<ActivityItem[]>(`${API_BASE}/activity`);
  }

  createBrief(input: CreateBriefInput): Observable<Brief> {
    return this.http.post<Brief>(`${API_BASE}/briefs`, input);
  }

  updateBrief(id: string, patch: UpdateBriefInput): Observable<Brief> {
    return this.http.patch<Brief>(
      `${API_BASE}/briefs/${encodeURIComponent(id)}`,
      patch,
    );
  }

  addNote(id: string, body: string): Observable<Brief> {
    return this.http.post<Brief>(
      `${API_BASE}/briefs/${encodeURIComponent(id)}/notes`,
      {
        body,
      },
    );
  }

  deleteBrief(id: string): Observable<DeletedBrief> {
    return this.http.delete<DeletedBrief>(
      `${API_BASE}/briefs/${encodeURIComponent(id)}`,
    );
  }
}
