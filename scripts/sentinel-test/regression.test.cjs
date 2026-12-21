const test = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');
const _ = require('lodash');

test('Lodash removes duplicate values', () => {
  assert.deepEqual(_.uniq([1, 2, 2, 3]), [1, 2, 3]);
});

test('Lodash reads nested properties', () => {
  const data = { user: { name: 'Sentinel' } };
  assert.equal(_.get(data, 'user.name'), 'Sentinel');
});

test('Lodash groups records correctly', () => {
  const result = _.groupBy([1, 2, 3, 4], n => n % 2);
  assert.deepEqual(result['0'], [2, 4]);
  assert.deepEqual(result['1'], [1, 3]);
});

test('Axios creates an HTTP client', () => {
  const client = axios.create({ timeout: 5000 });
  assert.equal(client.defaults.timeout, 5000);
});

test('Axios constructs query parameters', () => {
  const url = axios.getUri({
    url: 'https://example.com/search',
    params: { page: 2 }
  });

  assert.equal(url, 'https://example.com/search?page=2');
});

test('Axios exposes expected HTTP methods', () => {
  for (const method of ['get', 'post', 'put', 'delete']) {
    assert.equal(typeof axios[method], 'function');
  }
});