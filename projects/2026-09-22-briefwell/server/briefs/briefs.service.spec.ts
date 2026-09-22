import { BadRequestException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it } from 'vitest';

import { BriefsService } from './briefs.service';
import { ActivityItem, Brief } from './briefs.types';

function activityFor(activity: ActivityItem[], briefId: string): ActivityItem[] {
  return activity.filter((item) => item.briefId === briefId);
}

function briefById(briefs: Brief[], id: string): Brief | undefined {
  return briefs.find((brief) => brief.id === id);
}

describe('BriefsService', () => {
  let service: BriefsService;

  beforeEach(() => {
    service = new BriefsService();
  });

  describe('seeded store', () => {
    it('seeds at least five varied briefs ordered by newest update', () => {
      const briefs = service.list();

      expect(briefs.length).toBeGreaterThanOrEqual(5);
      expect(new Set(briefs.map((brief) => brief.status)).size).toBeGreaterThan(1);
      expect(new Set(briefs.map((brief) => brief.priority)).size).toBeGreaterThan(1);

      const updatedAt = briefs.map((brief) => brief.updatedAt);
      expect([...updatedAt].sort().reverse()).toEqual(updatedAt);

      for (const brief of briefs) {
        expect(brief.id).toMatch(/^brief-\d+$/);
        expect(brief.tags.length).toBeGreaterThan(0);
        expect(Array.isArray(brief.notes)).toBe(true);
        expect(brief.dueDate).toMatch(/^2026-/);
      }
    });

    it('seeds notes and a newest-first activity feed', () => {
      const activity = service.listActivity();

      expect(activity.length).toBeGreaterThanOrEqual(6);
      expect(activity.every((item) => item.briefTitle.length > 0)).toBe(true);
      const createdAt = activity.map((item) => item.createdAt);
      expect([...createdAt].sort().reverse()).toEqual(createdAt);
      expect(activity.some((item) => item.type === 'note')).toBe(true);
      expect(activity.some((item) => item.type === 'status')).toBe(true);
      expect(activity.some((item) => item.type === 'priority')).toBe(true);
      expect(activity.some((item) => item.type === 'archived')).toBe(true);

      const notes = service.list().flatMap((brief) => brief.notes);
      expect(notes.length).toBeGreaterThan(0);
      expect(notes.every((note) => note.author.length > 0 && note.body.length > 0)).toBe(true);
    });
  });

  describe('filtering', () => {
    it('filters by status and priority', () => {
      const review = service.list({ status: 'review' });
      expect(review.length).toBeGreaterThan(0);
      expect(review.every((brief) => brief.status === 'review')).toBe(true);

      const urgent = service.list({ priority: 'urgent' });
      expect(urgent.length).toBeGreaterThan(0);
      expect(urgent.every((brief) => brief.priority === 'urgent')).toBe(true);

      const combined = service.list({ status: 'inbox', priority: 'high' });
      expect(combined.length).toBeGreaterThan(0);
      expect(combined.every((brief) => brief.status === 'inbox' && brief.priority === 'high')).toBe(
        true,
      );
    });

    it("treats missing or 'all' filters as no-ops", () => {
      const all = service.list();
      expect(service.list({ status: 'all', priority: 'all' })).toEqual(all);
      expect(service.list({ status: '', priority: '', search: '   ' })).toEqual(all);
    });

    it('searches title, requester, team, summary and tags case-insensitively', () => {
      expect(service.list({ search: 'PODCAST' }).map((brief) => brief.id)).toContain('brief-1005');
      expect(service.list({ search: 'maya chen' }).map((brief) => brief.id)).toEqual([
        'brief-1001',
      ]);
      expect(service.list({ search: 'demand gen' }).map((brief) => brief.id)).toEqual([
        'brief-1006',
      ]);
      expect(service.list({ search: 'key visual' }).map((brief) => brief.id)).toEqual([
        'brief-1001',
      ]);
      expect(service.list({ search: 'no-such-brief' })).toEqual([]);
    });

    it('rejects unknown filter values', () => {
      expect(() => service.list({ status: 'bogus' })).toThrow(BadRequestException);
      expect(() => service.list({ priority: 'bogus' })).toThrow(BadRequestException);
    });
  });

  describe('create', () => {
    it('defaults to inbox/normal and normalizes tags', () => {
      const created = service.create({
        title: '  Paid social launch kit  ',
        requester: 'Ada Okafor',
        team: 'Growth',
        dueDate: '2026-09-25',
        summary: '  Build the paid social launch kit.  ',
        tags: ['  Launch ', 'launch', '', '  ', '#paid-social'],
      });

      expect(created.title).toBe('Paid social launch kit');
      expect(created.summary).toBe('Build the paid social launch kit.');
      expect(created.status).toBe('inbox');
      expect(created.priority).toBe('normal');
      expect(created.tags).toEqual(['Launch', '#paid-social']);
      expect(created.notes).toEqual([]);
      expect(created.createdAt).toBe(created.updatedAt);
      expect(Number.isNaN(Date.parse(created.createdAt))).toBe(false);

      const stored = service.get(created.id);
      expect(stored.id).toBe(created.id);

      const createdActivity = activityFor(service.listActivity(), created.id);
      expect(createdActivity.map((item) => item.type)).toEqual(['created']);
      expect(createdActivity[0]?.message).toContain('Ada Okafor');

      expect(service.list()[0]?.id).toBe(created.id);
    });

    it('accepts an explicit priority and clones returned briefs', () => {
      const created = service.create({
        title: 'Trade show keynote deck',
        requester: 'Ravi Shah',
        team: 'Exec Comms',
        dueDate: '2026-10-01',
        priority: 'urgent',
        summary: 'Draft the keynote deck for the autumn trade show.',
      });

      expect(created.priority).toBe('urgent');

      (created.tags as string[]).push('mutated');
      (created.notes as unknown[]).push({});
      const stored = service.get(created.id);
      expect(stored.tags).toEqual([]);
      expect(stored.notes).toEqual([]);

      const list = service.list();
      expect(list[0]).not.toBe(created);
      expect(list[0]?.id).toBe(created.id);
    });

    it('rejects invalid payloads', () => {
      const valid = {
        title: 'Valid title',
        requester: 'Valid requester',
        team: 'Valid team',
        dueDate: '2026-09-30',
        summary: 'Valid summary',
      };

      expect(() => service.create({ ...valid, title: '   ' })).toThrow(BadRequestException);
      expect(() => service.create({ ...valid, requester: '' })).toThrow(BadRequestException);
      expect(() => service.create({ ...valid, team: '' })).toThrow(BadRequestException);
      expect(() => service.create({ ...valid, dueDate: '' })).toThrow(BadRequestException);
      expect(() => service.create({ ...valid, summary: '' })).toThrow(BadRequestException);
      expect(() =>
        service.create({ ...valid, priority: 'critical' as unknown as 'urgent' }),
      ).toThrow(BadRequestException);
      expect(() => service.create({ ...valid, tags: 'launch' as unknown as string[] })).toThrow(
        BadRequestException,
      );
    });
  });

  describe('update', () => {
    it('changes status and records a status activity entry', () => {
      const before = service.get('brief-1002');
      const updated = service.update('brief-1002', { status: 'review' });

      expect(updated.status).toBe('review');
      expect(updated.id).toBe(before.id);
      expect(updated.updatedAt >= before.updatedAt).toBe(true);

      const activity = activityFor(service.listActivity(), 'brief-1002');
      const latest = activity[0];
      expect(latest?.type).toBe('status');
      expect(latest?.briefTitle).toBe(before.title);
      expect(latest?.message).toContain('Inbox');
      expect(latest?.message).toContain('In review');
      expect(service.get('brief-1002').status).toBe('review');
    });

    it('changes priority and edits scalar fields', () => {
      const updated = service.update('brief-1002', {
        priority: 'urgent',
        title: 'Onboarding email sequence rewrite v2',
        tags: ['email', ' Email ', 'lifecycle'],
      });

      expect(updated.priority).toBe('urgent');
      expect(updated.title).toBe('Onboarding email sequence rewrite v2');
      expect(updated.tags).toEqual(['email', 'lifecycle']);

      const activity = activityFor(service.listActivity(), 'brief-1002');
      expect(activity[0]?.type).toBe('priority');
      expect(activity[0]?.message).toContain('Urgent');
    });

    it('rejects invalid updates', () => {
      expect(() => service.update('brief-1002', { status: 'done' as unknown as 'review' })).toThrow(
        BadRequestException,
      );
      expect(() =>
        service.update('brief-1002', { priority: 'critical' as unknown as 'urgent' }),
      ).toThrow(BadRequestException);
      expect(() => service.update('brief-1002', { title: '  ' })).toThrow(BadRequestException);
      expect(() => service.update('brief-1002', { tags: [42 as unknown as string] })).toThrow(
        BadRequestException,
      );
    });
  });

  describe('notes', () => {
    it('appends a note authored by You and records note activity', () => {
      const before = service.get('brief-1003');
      const updated = service.addNote('brief-1003', { body: '  Trim the intro to ten seconds.  ' });

      expect(updated.notes).toHaveLength(before.notes.length + 1);
      const note = updated.notes.at(-1);
      expect(note?.body).toBe('Trim the intro to ten seconds.');
      expect(note?.author).toBe('You');
      expect(note?.id).toMatch(/^note-\d+$/);
      expect(Number.isNaN(Date.parse(note?.createdAt ?? ''))).toBe(false);
      expect(updated.updatedAt >= before.updatedAt).toBe(true);

      const activity = activityFor(service.listActivity(), 'brief-1003')[0];
      expect(activity?.type).toBe('note');
      expect(activity?.message).toContain('Trim the intro to ten seconds.');

      expect(service.get('brief-1003').notes).toHaveLength(before.notes.length + 1);
    });

    it('rejects an empty note body', () => {
      expect(() => service.addNote('brief-1003', { body: '   ' })).toThrow(BadRequestException);
    });
  });

  describe('remove', () => {
    it('deletes a brief and keeps an archived activity entry', () => {
      const removed = service.get('brief-1004');
      expect(service.remove('brief-1004')).toEqual({ deleted: true, id: 'brief-1004' });
      expect(briefById(service.list(), 'brief-1004')).toBeUndefined();
      expect(() => service.get('brief-1004')).toThrow(NotFoundException);

      const activity = activityFor(service.listActivity(), 'brief-1004');
      const archived = activity.find((item) => item.type === 'archived');
      expect(archived?.briefTitle).toBe(removed.title);
      expect(archived?.message.length).toBeGreaterThan(0);
    });
  });

  describe('unknown ids', () => {
    it('throws NotFoundException for every id-based operation', () => {
      expect(() => service.get('brief-9999')).toThrow(NotFoundException);
      expect(() => service.update('brief-9999', { status: 'review' })).toThrow(NotFoundException);
      expect(() => service.addNote('brief-9999', { body: 'Hello' })).toThrow(NotFoundException);
      expect(() => service.remove('brief-9999')).toThrow(NotFoundException);
    });
  });
});
