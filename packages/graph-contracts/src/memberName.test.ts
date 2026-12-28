/**
 * W-184: a method's name carries the class, struct or interface it is
 * defined in (`CircleRepository.Create`), wherever driller shows a name as
 * text; any other Node keeps its bare name. Identity (`id`, AD-19) is never
 * touched. The Nodes below are shaped as the backend gives them: a Go
 * receiver method's id has no receiver in it (`…repo.circle.Create`), so
 * only `memberOf` can say which type it belongs to.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  type EntryCandidateInputNode,
  listEntryCandidates,
  nodeDisplayName,
  type PathTraceEdge,
  type PathTraceNode,
  traceCallPath,
} from './index';

const P = 'Users-dev-feed.internal';

const circleCreate: PathTraceNode = {
  id: `${P}.usecase.repo.circle.Create`,
  name: 'Create',
  memberOf: { id: `${P}.usecase.repo.circle.CircleRepository`, name: 'CircleRepository' },
};
const postCreate: PathTraceNode = {
  id: `${P}.usecase.repo.post.Create`,
  name: 'Create',
  memberOf: { id: `${P}.usecase.repo.post.PostRepository`, name: 'PostRepository' },
};
const handler: PathTraceNode = { id: `${P}.controller.http.v1.createCircle`, name: 'createCircle' };

const calls = (source: PathTraceNode, target: PathTraceNode): PathTraceEdge => ({
  source: source.id,
  target: target.id,
  kind: 'CALLS',
});

describe('W-184: nodeDisplayName', () => {
  it('names a method by its type and itself', () => {
    assert.equal(nodeDisplayName(circleCreate), 'CircleRepository.Create');
  });

  it('keeps the bare name of a Node defined in no type', () => {
    assert.equal(nodeDisplayName(handler), 'createCircle');
  });
});

describe('W-184: Path Trace finds a method by its composed name', () => {
  const nodes = [handler, circleCreate, postCreate];
  const edges = [calls(handler, circleCreate)];

  it('resolves `Type.method` to that one method, though its id lacks the type', () => {
    const result = traceCallPath(nodes, edges, 'circlerepository.create');
    assert.equal(result.status, 'found');
    assert.deepEqual(result.status === 'found' ? result.path : [], [circleCreate.id]);
  });

  it('still offers every method of that name when only the bare name is typed, each named by its type', () => {
    const result = traceCallPath(nodes, edges, 'Create');
    assert.equal(result.status, 'ambiguous');
    assert.deepEqual(
      result.status === 'ambiguous' ? result.candidates.map((node) => [node.id, nodeDisplayName(node)]) : [],
      [
        [circleCreate.id, 'CircleRepository.Create'],
        [postCreate.id, 'PostRepository.Create'],
      ],
    );
  });

  it('names both ends of a trace with no route by their types', () => {
    const result = traceCallPath(nodes, edges, 'CircleRepository.Create', 'PostRepository.Create');
    assert.equal(result.status, 'no-route');
    assert.deepEqual(
      result.status === 'no-route' ? [nodeDisplayName(result.from), nodeDisplayName(result.to)] : [],
      ['CircleRepository.Create', 'PostRepository.Create'],
    );
  });

  it('matches a fragment of the composed name once nothing matches the bare name', () => {
    const result = traceCallPath(nodes, edges, 'PostRepository.Cr');
    assert.equal(result.status, 'found');
    assert.deepEqual(result.status === 'found' ? result.path : [], [postCreate.id]);
  });

  it('traces to a method named by its composed name', () => {
    const result = traceCallPath(nodes, edges, 'createCircle', 'CircleRepository.Create');
    assert.equal(result.status, 'found');
    assert.deepEqual(result.status === 'found' ? result.path : [], [handler.id, circleCreate.id]);
  });
});

describe('W-184: an entry candidate that is a method carries its type', () => {
  const at = (node: PathTraceNode, line: number): EntryCandidateInputNode & PathTraceNode => ({
    ...node,
    file: 'feed.go',
    startLine: line,
    endLine: line + 5,
  });
  // `CircleRepository.Create` calls three helpers and nothing calls it.
  const helpers = ['insert', 'index', 'notify'].map((name, i) => at({ id: `${P}.usecase.repo.circle.${name}`, name }, 40 + i * 10));
  const graph = [at(circleCreate, 10), at(postCreate, 20), ...helpers];
  const edges = helpers.map((helper) => calls(circleCreate, helper));
  const shownNames = (result: ReturnType<typeof listEntryCandidates>, kind: 'no-callers' | 'pinned') =>
    result.status === 'found'
      ? result.candidates.filter((candidate) => candidate.reason.kind === kind).map((candidate) => nodeDisplayName(candidate))
      : [];

  it('when it is suggested for having no callers', () => {
    assert.deepEqual(shownNames(listEntryCandidates(graph, edges), 'no-callers'), ['CircleRepository.Create']);
  });

  it('when it is pinned', () => {
    assert.deepEqual(shownNames(listEntryCandidates(graph, edges, { pinnedIds: [postCreate.id] }), 'pinned'), [
      'PostRepository.Create',
    ]);
  });
});
