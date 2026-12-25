#pragma once

/**
 * What a function* gives, for both memory modes: a sequence made as it is read.
 *
 * As in JavaScript it is one object, whoever holds it: a copy of a Generator is another handle to
 * the same sequence, so a loop goes on from where next() left it.
 */

#include "counted.hpp"
#include "error.hpp"
#include <coroutine>
#include <cstddef>
#include <exception>
#include <memory>
#include <optional>
#include <type_traits>
#include <utility>

namespace gs {

/** Thrown by a yield inside of an expression, where the generator is told to end. No catch clause of the program's takes it */
struct Closing {};
/** Returned by a generator that was told to end, which says nothing of what it returns */
struct Closed {};

/** What every generator of a T has, whatever it returns and is sent */
template<typename T>
struct GeneratorState {
  std::coroutine_handle<> frame;
  const T* item = nullptr;        // what it was last at, in the frame
  const void* sent = nullptr;     // what next(v) was called with, for as long as the call lasts
  void* returned = nullptr;       // what it returned, in the frame, until it is asked for
  std::exception_ptr error;       // what its body threw
  std::exception_ptr thrown;      // what throw(e) was called with
  Counted<void> keep;             // what its body reads: the object of a method, the closure of a function
  enum class At : unsigned char { Start, Item, Running, End };
  At at = At::Start;
  bool finishes = false;          // is there something in its body to be done when it is told to end?
  bool closing = false;           // is it told to end, and has the body not seen that yet?

  GeneratorState() = default;
  GeneratorState(const GeneratorState&) = delete;
  GeneratorState& operator=(const GeneratorState&) = delete;
  /** One that nobody reads any more just stays where it is, and so do those it was reading */
  ~GeneratorState() {
    if (!frame) return;
    const bool outer = std::exchange(abandoning(), true);
    frame.destroy();
    abandoning() = outer;
  }
  static bool& abandoning() {
    static thread_local bool now = false;
    return now;
  }

  bool started() const { return at != At::Start; }
  bool running() const { return at == At::Running; }
  bool over() const { return at == At::End; }

  void check() const {
    if (running()) throw TypeError(String("Generator is already running"));
  }

  /** Asked by the body after each yield: is it to go no further, as if it returned there? */
  bool ending() { return closing && std::exchange(closing, false); }

  /** On to the next item. Is there one? */
  bool advance() {
    if (at >= At::Running) [[unlikely]] {
      check();
      return false;
    }
    at = At::Running;
    frame.resume();
    if (!frame.done()) [[likely]] {
      at = At::Item;
      return true;
    }
    at = At::End;
    if (error) std::rethrow_exception(std::exchange(error, nullptr));
    return false;
  }

  /**
   * No further: what is to be done `finally` is done now, as part of the body. That may still
   * give an item, return something or throw
   */
  void close() {
    check();
    if (over()) return;
    returned = nullptr;
    if (!started() || !finishes) {
      at = At::Running;
      std::exchange(frame, nullptr).destroy();
      at = At::End;
      return;
    }
    closing = true;
    advance();
  }
};

/** What `yield` gives: what next(v) was called with */
template<typename N>
struct Sent {
  const N* value;
  bool* closing;
  N get() const { return value ? *value : N(); }
  /** The same inside of an expression, which cannot be left but by throwing */
  N within() const {
    if (*closing && std::exchange(*closing, false)) [[unlikely]] throw Closing{};
    return get();
  }
};
template<>
struct Sent<void> {};

/** Said at the start of a generator's body, if it has something to do when it is told to end: gives its state */
struct Finishes {};

template<typename T, typename R, typename N>
class Generator;

namespace detail {

template<typename T, typename R, typename N>
struct GeneratorPromiseBase {
  GeneratorState<T>* state = nullptr;

  Generator<T, R, N> made(std::coroutine_handle<> frame);

  std::suspend_always initial_suspend() const noexcept { return {}; }
  std::suspend_always final_suspend() const noexcept { return {}; }
  void unhandled_exception() {
    try { throw; }
    catch (const Closing&) {}
    catch (...) { state->error = std::current_exception(); }
  }

  struct Yielded {
    GeneratorState<T>* state;
    bool await_ready() const noexcept { return false; }
    void await_suspend(std::coroutine_handle<>) const noexcept {}
    Sent<N> await_resume() const {
      if (state->thrown) [[unlikely]] std::rethrow_exception(std::exchange(state->thrown, nullptr));
      if constexpr (std::is_void_v<N>) return {};
      else return {static_cast<const N*>(std::exchange(state->sent, nullptr)), &state->closing};
    }
  };

  // (what is made for the item lives in the frame until the body goes on)
  Yielded yield_value(const T& item) noexcept {
    state->item = std::addressof(item);
    return {state};
  }

  struct Told {
    GeneratorState<T>* state;
    bool await_ready() const noexcept { return true; }
    void await_suspend(std::coroutine_handle<>) const noexcept {}
    GeneratorState<T>& await_resume() const noexcept { return *state; }
  };
  Told await_transform(Finishes) const noexcept {
    state->finishes = true;
    return {state};
  }
};

template<typename T, typename R, typename N>
struct GeneratorPromise : GeneratorPromiseBase<T, R, N> {
  std::optional<R> result;

  Generator<T, R, N> get_return_object() {
    return this->made(std::coroutine_handle<GeneratorPromise>::from_promise(*this));
  }
  void return_value(Closed) const noexcept {}
  void return_value(R value) {
    result.emplace(std::move(value));
    this->state->returned = std::addressof(*result);
  }
};

template<typename T, typename N>
struct GeneratorPromise<T, void, N> : GeneratorPromiseBase<T, void, N> {
  Generator<T, void, N> get_return_object() {
    return this->made(std::coroutine_handle<GeneratorPromise>::from_promise(*this));
  }
  void return_void() const noexcept {}
};

}  // namespace detail

/** A sequence of T. R is what it returns, and N what next(v) sends it, where the program says so */
template<typename T, typename R = void, typename N = void>
class Generator {
public:
  using promise_type = detail::GeneratorPromise<T, R, N>;
  using Item = T;

  Generator() = default;
  Generator(std::nullptr_t) {}
  explicit Generator(Counted<GeneratorState<T>> state) : state_(std::move(state)) {}

  /** Where no more is said than what it gives, one that also returns or is sent something will do */
  template<typename R2, typename N2>
    requires ((std::is_void_v<R> || std::is_same_v<R, R2>) && (std::is_void_v<N> || std::is_same_v<N, N2>) &&
              !(std::is_same_v<R, R2> && std::is_same_v<N, N2>))
  Generator(const Generator<T, R2, N2>& other) : state_(other.state()) {}

  const Counted<GeneratorState<T>>& state() const { return state_; }

  bool advance() const { return state_ && state_->advance(); }
  void close() const { if (state_) state_->close(); }

  struct iterator {
    GeneratorState<T>* state;

    const T& operator*() const { return *state->item; }
    iterator& operator++() { state->advance(); return *this; }
    bool operator!=(std::default_sentinel_t) const { return state && !state->over(); }
    bool operator==(std::default_sentinel_t) const { return !state || state->over(); }
  };

  iterator begin() const {
    advance();
    return iterator{state_.get()};
  }
  std::default_sentinel_t end() const { return {}; }

  explicit operator bool() const { return !!state_; }
  friend bool operator==(const Generator& a, const Generator& b) { return a.state_ == b.state_; }
  friend bool operator==(const Generator& a, std::nullptr_t) { return !a.state_; }

private:
  Counted<GeneratorState<T>> state_;
};

template<typename T, typename R, typename N>
Generator<T, R, N> detail::GeneratorPromiseBase<T, R, N>::made(std::coroutine_handle<> frame) {
  auto made = makeCounted<GeneratorState<T>>();
  made->frame = frame;
  state = made.get();
  return Generator<T, R, N>(std::move(made));
}

template<typename G> constexpr bool isGenerator = false;
template<typename T, typename R, typename N> constexpr bool isGenerator<Generator<T, R, N>> = true;

namespace detail {
/** What next() gives, an object of a value and whether that was the end */
template<typename S, typename T, typename R, typename N>
S stepped(const Generator<T, R, N>& items) {
  S out{};
  out.done = !items.advance();
  if (!out.done) out.value = *items.state()->item;
  else if constexpr (!std::is_void_v<R>) {
    // (it is returned once: after that there is nothing)
    auto* state = items.state().get();
    if (state && state->returned) out.value = *static_cast<R*>(std::exchange(state->returned, nullptr));
  }
  return out;
}
}  // namespace detail

/** items.next() */
template<typename S, typename T, typename R, typename N>
S nextOf(const Generator<T, R, N>& items) { return detail::stepped<S>(items); }

/** items.next(value) */
template<typename S, typename T, typename R, typename N>
S nextOf(const Generator<T, R, N>& items, const std::type_identity_t<N>& value) {
  auto* state = items.state().get();
  // (nothing is waiting for what the first call sends)
  if (state && state->at == GeneratorState<T>::At::Item) state->sent = std::addressof(value);
  return detail::stepped<S>(items);
}

/** items.return() and items.return(value). Its `finally` blocks may give or return something else */
template<typename S, typename T, typename R, typename N, typename V>
S returnOf(const Generator<T, R, N>& items, const V& value);

template<typename S, typename T, typename R, typename N>
S returnOf(const Generator<T, R, N>& items) { return returnOf<S>(items, decltype(S::value){}); }

template<typename S, typename T, typename R, typename N, typename V>
S returnOf(const Generator<T, R, N>& items, const V& value) {
  items.close();
  S out{};
  auto* state = items.state().get();
  out.done = !state || state->over();
  if (!out.done) out.value = *state->item;
  else {
    if constexpr (!std::is_same_v<V, std::nullptr_t>) out.value = value;
    if constexpr (!std::is_void_v<R>) {
      if (state && state->returned) out.value = *static_cast<R*>(std::exchange(state->returned, nullptr));
    }
  }
  return out;
}

/** items.throw(error): thrown where the generator waits, which may catch it and go on */
template<typename S, typename T, typename R, typename N, typename E>
S throwOf(const Generator<T, R, N>& items, const E& error) {
  auto* state = items.state().get();
  if (state) state->check();
  if (!state || !state->started() || state->over()) {
    items.close();
    raise(error);
  }
  try { raise(error); }
  catch (...) { state->thrown = std::current_exception(); }
  return detail::stepped<S>(items);
}

/** A loop over a generator. One that is left early is told to end */
template<typename G>
class GeneratorRange {
public:
  explicit GeneratorRange(G items) : items_(std::move(items)) {}
  GeneratorRange(const GeneratorRange&) = delete;
  GeneratorRange& operator=(const GeneratorRange&) = delete;
  ~GeneratorRange() noexcept(false) {
    auto* state = items_.state().get();
    if (!state || state->running() || state->over() || state->abandoning()) return;
    if (std::uncaught_exceptions() == before_) state->close();
    else {
      // (what the loop threw counts, not what ending the generator throws)
      try { state->close(); } catch (...) {}
    }
  }

  auto begin() const { return items_.begin(); }
  std::default_sentinel_t end() const { return {}; }

private:
  G items_;
  int before_ = std::uncaught_exceptions();
};

template<typename G>
  requires isGenerator<std::remove_cvref_t<G>>
GeneratorRange<std::remove_cvref_t<G>> iterate(G&& items) { return GeneratorRange<std::remove_cvref_t<G>>(items); }

/** A generator, with what its body reads kept alive for as long */
template<typename T, typename R, typename N>
Generator<T, R, N> holding(Counted<void> keep, Generator<T, R, N> items) {
  items.state()->keep = std::move(keep);
  return items;
}

}  // namespace gs
