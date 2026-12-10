import client from './client';
import { appendPageParams } from './queryParams';
import type { PageParams, PagedResponse } from '@/types/finance.types';
import type {
  ManhourDiff, ManhourFilter, ManhourOptions, ManhourPeopleOverrides, ManhourPeopleResponse, ManhourPersonRow, ManhourProjectRow, ManhourSummary,
} from '@/types/manhour.types';

/** 빈 값은 보내지 않음 — 서버는 빈 값을 '필터 없음'으로 보지만 주소를 짧게 */
const filterParams = (f: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(f).filter(([, v]) => !!v));

/** 필터 → 쿼리 — 파트는 여러 개라 part를 반복해서 붙임(서버 request.args.getlist) */
const filterQuery = (f: ManhourFilter): URLSearchParams => {
  const p = new URLSearchParams(filterParams({ year: f.year, team: f.team, who: f.who }));
  f.parts.forEach(v => p.append('part', v));
  return p;
};

export const getManhourOptions = (year: string): Promise<ManhourOptions> =>
  client.get<ManhourOptions>('/manhour/options', { params: filterParams({ year }) }).then(r => r.data);

export const getManhourSummary = (f: ManhourFilter): Promise<ManhourSummary> =>
  client.get<ManhourSummary>('/manhour/summary', { params: filterQuery(f) }).then(r => r.data);

export const getManhourData = (f: ManhourFilter, page: PageParams): Promise<PagedResponse<ManhourPersonRow>> => {
  const params = filterQuery(f);
  appendPageParams(params, page);
  return client.get<PagedResponse<ManhourPersonRow>>('/manhour/data', { params }).then(r => r.data);
};

export const getManhourProjects = (year: string, who: string): Promise<{ data: ManhourProjectRow[]; total: number }> =>
  client.get<{ data: ManhourProjectRow[]; total: number }>('/manhour/data/projects', { params: filterParams({ year, who }) }).then(r => r.data);

export const getManhourDiff = (code: string, year: string): Promise<ManhourDiff> =>
  client.get<ManhourDiff>('/manhour/diff', { params: filterParams({ code, year }) }).then(r => r.data);

export const getManhourPeople = (): Promise<ManhourPeopleResponse> =>
  client.get<ManhourPeopleResponse>('/settings/manhour-people').then(r => r.data);

/** 관리자 — 고친 명단 전체를 교체(실적 엑셀 기준값은 서버가 따로 유지) */
export const putManhourPeople = (people: ManhourPeopleOverrides): Promise<{ ok: boolean; count: number }> =>
  client.put<{ ok: boolean; count: number }>('/settings/manhour-people', { people }).then(r => r.data);
