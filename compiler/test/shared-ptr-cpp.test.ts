/**
 * gs::shared_ptr, which counts the references to what a program makes in ownership mode, and
 * is only ever touched on the thread of the event loop
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { hasCompiler } from './helpers/cpp.js';

const root = path.resolve(__dirname, '..');

describe.skipIf(!hasCompiler() || process.platform === 'win32')('gs::shared_ptr', () => {
  let dir: string;
  beforeAll(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsc-ptr-')); });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  const run = (name: string, code: string): string[] => {
    const source = path.join(dir, `${name}.cpp`);
    const binary = path.join(dir, name);
    fs.writeFileSync(source, code);
    execFileSync('c++', ['-std=c++20', '-w', '-g', '-fsanitize=address,undefined', '-fno-sanitize-recover=all',
      '-I', root, source, '-o', binary], { stdio: 'pipe' });
    return execFileSync(binary, { stdio: 'pipe' }).toString().trim().split('\n');
  };

  it('should keep an object for as long as it is referred to, and no longer', () => {
    expect(run('counts', `
#include "runtime/cpp/ownership/shared_ptr.hpp"
#include <cstdio>
#include <stdexcept>
#include <string>
#include <unordered_set>

static int alive = 0;
struct Base { int a = 1; Base() { ++alive; } Base(const Base&) { ++alive; } virtual ~Base() { --alive; } };
struct Other { int b = 2; virtual ~Other() = default; };
struct Derived : Other, Base, gs::enable_shared_from_this<Derived> { std::string s = "derived"; gs::shared_ptr<Derived> next; };
struct Throws { Throws() { throw std::runtime_error("no"); } };
static gs::shared_ptr<Derived> global;
struct ComesBack { ~ComesBack() { std::printf("back %d\\n", global == nullptr); } gs::shared_ptr<Derived> d; };

int main() {
  {
    auto d = gs::make_shared<Derived>();
    gs::shared_ptr<Base> b = d;                      // the base is not where the object starts
    std::printf("%ld %d\\n", d.use_count(), b->a);
    d.reset();
    std::printf("%d %ld\\n", alive, b.use_count());
    auto again = gs::dynamic_pointer_cast<Derived>(b);
    std::printf("%s %d\\n", again->s.c_str(), again == gs::static_pointer_cast<Derived>(b));
    std::printf("%d\\n", again->shared_from_this() == again);
    std::printf("%d\\n", gs::dynamic_pointer_cast<Derived>(gs::make_shared<Base>()) == nullptr);
  }
  std::printf("alive %d\\n", alive);
  {
    auto d = gs::make_shared<Derived>();
    gs::shared_ptr<std::string> part(d, &d->s);      // to a part, which keeps the whole
    d = nullptr;
    std::printf("%s %d\\n", part->c_str(), alive);
  }
  std::printf("alive %d\\n", alive);
  {
    auto d = gs::make_shared<Derived>();
    gs::detail::WeakRef<Base> weak = d;
    auto copy = weak;
    std::printf("%d %d\\n", weak.expired(), weak.lock()->a);
    d.reset();
    std::printf("%d %d %d\\n", weak.expired(), copy.lock() == nullptr, alive);
  }
  {
    auto head = gs::make_shared<Derived>();
    head->next = gs::make_shared<Derived>();
    head->next->next = gs::make_shared<Derived>();
    head = head->next;                               // held only by what is let go of
    std::printf("%d\\n", alive);
    head = std::move(head->next);
    std::printf("%d\\n", alive);
    head = head;
    std::printf("%s\\n", head->s.c_str());
  }
  std::printf("alive %d\\n", alive);
  {
    Derived copied(*gs::make_shared<Derived>());     // a copy is an object of its own
    try { copied.shared_from_this(); } catch (const std::bad_weak_ptr&) { std::printf("not shared\\n"); }
    try { gs::make_shared<Throws>(); } catch (const std::runtime_error& e) { std::printf("%s\\n", e.what()); }
    global = gs::make_shared<Derived>();
    auto c = gs::make_shared<ComesBack>();
    c->d = global;
    global = nullptr;
    c = nullptr;
  }
  std::unordered_set<gs::shared_ptr<int>> set;
  auto n = gs::make_shared<int>(3);
  set.insert(n); set.insert(n);
  std::printf("%zu %d\\n", set.size(), alive);
}
`)).toEqual([
      '2 1', '1 1', 'derived 1', '1', '1', 'alive 0',
      'derived 1', 'alive 0',
      '0 1', '1 1 0',
      '2', '1', 'derived', 'alive 0',
      'not shared', 'no', 'back 1', '1 0',
    ]);
  }, 120000);

  // or the thread that did the work could be the one to end what the promise it settles holds
  it('should let go of background work before the loop has its result', () => {
    expect(run('background', `
#include "runtime/cpp/shared/event_loop.hpp"
#include <atomic>
#include <cstdio>
#include <memory>

static std::atomic<bool> gone;
struct Held {                                        // slow to go, so that being late shows
  ~Held() { std::this_thread::sleep_for(std::chrono::milliseconds(20)); gone = true; }
};

int main() {
  int late = 0;
  for (int i = 0; i < 5; i++) {
    gone = false;
    gs::EventLoop::inBackground([held = std::make_shared<Held>()]() -> gs::EventLoop::Task { return [] {}; });
    gs::EventLoop::takeBackground(std::nullopt);
    if (!gone) late++;
  }
  std::printf("%d\\n", late);
}
`)).toEqual(['0']);
  }, 120000);
});
