#pragma once

/**
 * GoodScript Timer Support
 * 
 * Provides setTimeout/clearTimeout functionality for C++ runtime.
 * 
 * THREAD SAFETY: Implements an event queue model similar to JavaScript/Node.js.
 * Timer threads only enqueue callbacks - they never execute user code directly.
 * User code must call processTimers() to execute pending callbacks on the main thread.
 * 
 * This maintains GoodScript's single-threaded execution guarantee while providing
 * async timer functionality compatible with TypeScript semantics.
 * 
 * NOTE: Timer support requires threading and is disabled for wasm32-wasi target.
 */

#include <functional>
#include <chrono>
#include <cstddef>
#include <optional>

#include "event_loop.hpp"

// Timer support needs a thread to sleep on, which wasm32-wasi does not have
#if !defined(__wasi__)

#include <map>
#include <thread>

namespace gs {

/**
 * The timers of a program: a list of what is due and when, kept by one thread.
 * A program runs its statements, then the event loop runs the timers in the order
 * they fall due (runEventLoop, called by main), as JavaScript does.
 */
class TimerManager {
    struct Timer {
        std::function<void()> callback;
        int interval;
        bool repeating;
    };
    using Clock = std::chrono::steady_clock;

    // Due time and id make the key, so timers due together run in the order they were set
    static std::map<std::pair<Clock::time_point, int>, Timer>& timers() {
        static std::map<std::pair<Clock::time_point, int>, Timer> list;
        return list;
    }
    static int& lastId() { static int id = 0; return id; }

    static int schedule(std::function<void()> callback, int milliseconds, bool repeating, int id) {
        if (milliseconds < 1) milliseconds = 1;
        timers().emplace(std::make_pair(Clock::now() + std::chrono::milliseconds(milliseconds), id),
                         Timer{std::move(callback), milliseconds, repeating});
        return id;
    }

public:
    static int setTimeout(std::function<void()> callback, int milliseconds) {
        return schedule(std::move(callback), milliseconds, false, ++lastId());
    }
    static int setInterval(std::function<void()> callback, int milliseconds) {
        return schedule(std::move(callback), milliseconds, true, ++lastId());
    }
    static void clear(int id) {
        for (auto it = timers().begin(); it != timers().end(); ++it) {
            if (it->first.second == id) { timers().erase(it); return; }
        }
    }
    static void clearTimeout(int id) { clear(id); }
    static void clearInterval(int id) { clear(id); }

    /** Run the first timer that is due; true if there was one, false if none is left or none is due yet */
    static bool runDue(bool wait) {
        if (timers().empty()) return false;
        auto first = timers().begin();
        if (first->first.first > Clock::now()) {
            if (!wait) return false;
            std::this_thread::sleep_until(first->first.first);
        }
        int id = first->first.second;
        Timer timer = std::move(first->second);
        timers().erase(first);
        if (timer.repeating) schedule(timer.callback, timer.interval, true, id);
        timer.callback();
        return true;
    }

    static bool hasPending() { return !timers().empty(); }

    static std::optional<Clock::time_point> nextDue() {
        if (timers().empty()) return std::nullopt;
        return timers().begin()->first.first;
    }
};

// (a timer is a number to the program, which may keep it in an array or a field, or have none)
inline double setTimeout(std::function<void()> callback, int milliseconds) {
    return TimerManager::setTimeout(std::move(callback), milliseconds);
}
inline double setInterval(std::function<void()> callback, int milliseconds) {
    return TimerManager::setInterval(std::move(callback), milliseconds);
}
inline void clearTimeout(double id) { TimerManager::clearTimeout(static_cast<int>(id)); }
inline void clearTimeout(std::optional<double> id) { if (id) clearTimeout(*id); }
inline void clearTimeout(std::nullptr_t) {}
inline void clearInterval(double id) { TimerManager::clearInterval(static_cast<int>(id)); }
inline void clearInterval(std::optional<double> id) { if (id) clearInterval(*id); }
inline void clearInterval(std::nullptr_t) {}

/** Run the timers that are due now */
inline int processTimers(int = 0) {
    int ran = 0;
    while (TimerManager::runDue(false)) ran++;
    return ran;
}

inline bool hasPendingTimers() { return TimerManager::hasPending(); }

/**
 * What a program does after its last statement: until nothing is left, run what is queued,
 * then one thing more, a timer that is due or work another thread has finished
 */
inline void runEventLoop() {
    for (;;) {
        EventLoop::drain();
        if (TimerManager::runDue(false)) continue;
        if (EventLoop::hasBackground()) {
            EventLoop::takeBackground(TimerManager::nextDue());
            continue;
        }
        if (!TimerManager::runDue(true)) return;
    }
}

} // namespace gs

#else // __wasi__

// Stub implementation for wasm32-wasi (no threading support)
namespace gs {

// Stub timer functions that do nothing
inline double setTimeout(std::function<void()>, double) { return -1.0; }
inline void clearTimeout(double) {}
inline double setInterval(std::function<void()>, double) { return -1.0; }
inline void clearInterval(double) {}
inline int processTimers(int = 0) { return 0; }
inline void runEventLoop() { EventLoop::drain(); }
inline bool hasPendingTimers() { return false; }

// Optional overloads
inline double setTimeout(std::function<void()>, std::optional<double>) { return -1.0; }
inline void clearTimeout(std::optional<double>) {}
inline void clearTimeout(std::nullptr_t) {}
inline double setInterval(std::function<void()>, std::optional<double>) { return -1.0; }
inline void clearInterval(std::optional<double>) {}
inline void clearInterval(std::nullptr_t) {}

} // namespace gs

#endif // __wasi__
