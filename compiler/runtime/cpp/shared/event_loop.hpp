#pragma once

/**
 * The event loop of a program, as JavaScript has it: one thread, which runs what a program
 * has queued (the continuations of promises) before it takes up the next timer, or the next
 * piece of work finished elsewhere.
 */

#include <cstdlib>
#include <deque>
#include <exception>
#include <functional>
#include <iostream>
#include <utility>
#include <vector>

#if !defined(__wasi__)
#include <chrono>
#include <condition_variable>
#include <mutex>
#include <optional>
#include <thread>
#endif

namespace gs {

class EventLoop {
public:
  using Task = std::function<void()>;

  static void queueMicrotask(Task task) { microtasks().push_back(std::move(task)); }

  /** A rejected promise: the program ends if nothing has asked for it by the time the queue is empty */
  static void rejected(std::function<bool()> handled, std::exception_ptr reason) {
    rejections().push_back({std::move(handled), std::move(reason)});
  }

  static void drain() {
    auto& queue = microtasks();
    while (!queue.empty()) {
      Task task = std::move(queue.front());
      queue.pop_front();
      task();
    }
    auto waiting = std::move(rejections());
    rejections().clear();
    for (auto& [handled, reason] : waiting) {
      if (!handled()) uncaught(reason);
    }
  }

#if !defined(__wasi__)
  /**
   * Work on a thread of its own. It hands back what is left to do on the loop's thread,
   * which waits for it before the program ends
   */
  static void inBackground(std::function<Task()> work) {
    ++background().running;
#ifdef GS_GC_MODE
    // what a thread is started with is held where the collector does not look
    gc::LibraryMemory memory;
#endif
    std::thread([work = std::move(work)]() mutable {
#ifdef GS_GC_MODE
      gc::KnownThread known;
#endif
      Task then = work();
      // (what the work holds, such as the promise it settles, must not be let go of here once
      // the loop has the result: this could be the last to do so, and what a program makes is
      // only counted on the loop's thread)
      work = nullptr;
      auto& shared = background();
      std::lock_guard<std::mutex> lock(shared.mutex);
      shared.done.push_back(std::move(then));
      shared.ready.notify_one();
    }).detach();
  }

  /** Whether there is work on another thread, or finished and not yet taken up */
  static bool hasBackground() { return background().running > 0; }

  /** Take up finished background work, waiting for some until the time given (or for as long as it takes) */
  static bool takeBackground(std::optional<std::chrono::steady_clock::time_point> until) {
    auto& shared = background();
    Task then;
    {
      std::unique_lock<std::mutex> lock(shared.mutex);
      auto ready = [&] { return !shared.done.empty(); };
      if (until) shared.ready.wait_until(lock, *until, ready);
      else shared.ready.wait(lock, ready);
      if (shared.done.empty()) return false;
      then = std::move(shared.done.front());
      shared.done.pop_front();
    }
    --shared.running;
    then();
    return true;
  }
#endif

private:
  struct Rejection {
    std::function<bool()> handled;
    std::exception_ptr reason;
  };

  static std::deque<Task>& microtasks() { static std::deque<Task> queue; return queue; }
  static std::vector<Rejection>& rejections() { static std::vector<Rejection> list; return list; }

  static void uncaught(const std::exception_ptr& reason) {
    std::cout.flush();
    try {
      std::rethrow_exception(reason);
    } catch (const std::exception& error) {
      std::cerr << "Uncaught (in promise) " << error.what() << std::endl;
    } catch (...) {
      std::cerr << "Uncaught (in promise)" << std::endl;
    }
    std::exit(1);
  }

#if !defined(__wasi__)
  struct Background {
    std::mutex mutex;
    std::condition_variable ready;
    std::deque<Task> done;
    int running = 0; // only the loop's thread counts
  };
  // (never destroyed: a thread may still be about to use it when the program ends)
  static Background& background() { static Background* shared = new Background; return *shared; }
#endif
};

} // namespace gs
