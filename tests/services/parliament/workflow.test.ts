/**
 * @fileoverview Shared workflow deadlines, cancellation precedence, and timer cleanup.
 * @module tests/services/parliament/workflow.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  remainingWorkflowMs,
  type WorkflowContext,
  withStopAt,
  withWorkflow,
} from '@/services/parliament/workflow.js';

/** Pending work that settles only when its scope's signal aborts. */
function untilAborted(scope: WorkflowContext): Promise<never> {
  return new Promise((_resolve, reject) => {
    scope.signal.addEventListener('abort', () => reject(scope.signal.reason), { once: true });
  });
}

afterEach(() => vi.useRealTimers());

describe('Parliament workflow budget', () => {
  it('shares one monotonic deadline and disarms the timer after success', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const result = await withWorkflow(createMockContext(), async (workflow) => {
      expect(remainingWorkflowMs(workflow)).toBe(45_000);
      await vi.advanceTimersByTimeAsync(40_000);
      expect(remainingWorkflowMs(workflow)).toBe(5_000);
      workflow.sources.push({
        url: 'https://ws.parlament.ch/odata.svc/Session',
        retrievedAt: '2026-10-25',
      });
      return workflow.sources.length;
    });
    expect(result).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('checks expiry even when an operation returns successfully after the deadline', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    await expect(
      withWorkflow(createMockContext(), async () => {
        await vi.advanceTimersByTimeAsync(45_000);
        return 'late';
      }),
    ).rejects.toMatchObject({
      code: JsonRpcErrorCode.Timeout,
      data: { reason: 'workflow_deadline_exceeded' },
    });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('retains caller cancellation over expiry and cleans up a failed operation', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const controller = new AbortController();
    const reason = new DOMException('Caller stopped research.', 'AbortError');
    await expect(
      withWorkflow(createMockContext({ signal: controller.signal }), async () => {
        await vi.advanceTimersByTimeAsync(45_000);
        controller.abort(reason);
        throw new Error('Other failure');
      }),
    ).rejects.toBe(reason);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('never starts a cancelled operation and propagates programmer failures', async () => {
    const operation = vi.fn();
    const reason = new DOMException('Cancelled before request.', 'AbortError');
    await expect(
      withWorkflow(createMockContext({ signal: AbortSignal.abort(reason) }), operation),
    ).rejects.toBe(reason);
    expect(operation).not.toHaveBeenCalled();
    const failure = new Error('Invalid internal state');
    await expect(
      withWorkflow(createMockContext(), async () => {
        throw failure;
      }),
    ).rejects.toBe(failure);
  });
});

describe('Parliament workflow stop scope', () => {
  it('returns finished work with shared provenance and the parent deadline', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const outcome = await withWorkflow(createMockContext(), async (workflow) => {
      const result = await withStopAt(workflow, performance.now() + 10_000, async (scope) => {
        await vi.advanceTimersByTimeAsync(9_999);
        expect(remainingWorkflowMs(scope)).toBe(35_001);
        scope.sources.push({ url: 'https://ws.parlament.ch/odata.svc/Business', retrievedAt: '' });
        return 'range';
      });
      expect(workflow.sources).toHaveLength(1);
      expect(workflow.signal.aborted).toBe(false);
      return result;
    });
    expect(outcome).toEqual({ completed: true, value: 'range' });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('reports work cut short at its stop time without failing the workflow', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    await withWorkflow(createMockContext(), async (workflow) => {
      const started = performance.now();
      let scopeSignal: AbortSignal | undefined;
      const pending = withStopAt(workflow, started + 10_000, (scope) => {
        scopeSignal = scope.signal;
        return untilAborted(scope);
      });
      await vi.advanceTimersByTimeAsync(9_999);
      expect(scopeSignal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await pending).toEqual({ completed: false });
      expect(performance.now() - started).toBe(10_000);
      expect(workflow.signal.aborted).toBe(false);
      expect(remainingWorkflowMs(workflow)).toBe(35_000);
    });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rejects with caller cancellation even when it lands with the stop', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const controller = new AbortController();
    const reason = new DOMException('Caller stopped the scan.', 'AbortError');
    const request = createMockContext({ signal: controller.signal });
    const workflow = {
      request,
      signal: request.signal,
      deadlineAt: performance.now() + 45_000,
      sources: [],
    };
    const pending = withStopAt(
      workflow,
      performance.now() + 1_000,
      (scope) =>
        new Promise<never>((_resolve, reject) => {
          scope.signal.addEventListener(
            'abort',
            () => {
              controller.abort(reason);
              reject(scope.signal.reason);
            },
            { once: true },
          );
        }),
    ).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await pending).toBe(reason);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rejects with the parent deadline when it comes before the stop', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const pending = withWorkflow(createMockContext(), (workflow) =>
      withStopAt(workflow, performance.now() + 60_000, untilAborted),
    ).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(45_000);
    expect(await pending).toMatchObject({
      code: JsonRpcErrorCode.Timeout,
      data: { reason: 'workflow_deadline_exceeded' },
    });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rejects with a failure that lands before the stop', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const failure = new Error('Parliament Business request failed with HTTP 400.');
    await withWorkflow(createMockContext(), async (workflow) => {
      await expect(
        withStopAt(workflow, performance.now() + 10_000, async () => {
          await vi.advanceTimersByTimeAsync(9_999);
          throw failure;
        }),
      ).rejects.toBe(failure);
    });
    expect(vi.getTimerCount()).toBe(0);
  });
});
