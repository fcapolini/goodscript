#pragma once

/**
 * gs::Promise<T>: a JavaScript promise, and what an async function returns.
 *
 * An async function starts as soon as it is called and runs until it first waits. What waits
 * for a promise is queued on the event loop when the promise settles, never run in the middle
 * of whatever settled it, so things happen in the order they do in JavaScript.
 *
 * Shared by both memory modes. Include after the mode's String and Array, and error.hpp.
 */

#include "counted.hpp"
#include <any>
#include <coroutine>
#include <exception>
#include <memory>
#include <optional>
#include <string>
#include <tuple>
#include <type_traits>
#include <utility>
#include <variant>
#include <vector>

#include "event_loop.hpp"
#include "inspect.hpp"

namespace gs {

template<typename T> class Promise;

namespace detail {

template<typename T> using Stored = std::conditional_t<std::is_void_v<T>, std::monostate, T>;

template<typename R> struct Unwrapped { using type = R; };
template<typename U> struct Unwrapped<Promise<U>> { using type = U; };

template<typename T> struct IsPromise : std::false_type {};
template<typename U> struct IsPromise<Promise<U>> : std::true_type {};

/** Is it a union, or an optional, that has a promise in it? */
template<typename T> struct MayBePromise : std::false_type {};
template<typename... Ts> struct MayBePromise<Union<Ts...>> : std::bool_constant<(IsPromise<Ts>::value || ...)> {};
template<typename U> struct MayBePromise<std::optional<U>>
  : std::bool_constant<IsPromise<U>::value || MayBePromise<U>::value> {};

/** Types without those that are there twice, and without their optional, which is said of the whole */
template<typename... Ts> struct TypeList {};
template<typename Seen, typename... Ts> struct Distinct;
template<typename... Seen> struct Distinct<TypeList<Seen...>> { using type = Union<Seen...>; };
template<typename One> struct Distinct<TypeList<One>> { using type = One; };
template<typename... Seen, typename T, typename... Ts>
struct Distinct<TypeList<Seen...>, T, Ts...>
  : std::conditional_t<std::is_void_v<T> || (std::is_same_v<Seen, T> || ...), Distinct<TypeList<Seen...>, Ts...>, Distinct<TypeList<Seen..., T>, Ts...>> {};
template<typename T> struct Bare { using type = T; static constexpr bool optional = false; };
template<> struct Bare<void> { using type = void; static constexpr bool optional = true; };
template<typename T> struct Bare<std::optional<T>> { using type = T; static constexpr bool optional = true; };

/** What await gives of it */
template<typename T> struct AwaitedOf { using type = T; };
template<typename U> struct AwaitedOf<Promise<U>> { using type = U; };
template<typename... Ts> struct AwaitedOf<Union<Ts...>> {
  using whole = typename Distinct<TypeList<>, typename Bare<typename AwaitedOf<Ts>::type>::type...>::type;
  using type = std::conditional_t<(Bare<typename AwaitedOf<Ts>::type>::optional || ...), std::optional<whole>, whole>;
};
template<typename U> struct AwaitedOf<std::optional<U>> {
  using held = typename AwaitedOf<U>::type;
  using type = std::conditional_t<std::is_void_v<held> || Bare<held>::optional, held, std::optional<held>>;
};

template<typename V> Promise<typename AwaitedOf<V>::type> settled(V value);

template<typename T>
struct PromiseState {
  enum class Status { Pending, Fulfilled, Rejected };

  Status status = Status::Pending;
  std::optional<Stored<T>> value;
  std::exception_ptr reason;
  std::vector<std::function<void()>> waiting;
  std::vector<std::function<void()>> twins; // the same promise, of what it is said to be: settled with it
  std::vector<std::any> held; // what has to live until this settles
  bool handled = false;
  bool locked = false; // resolved with another promise, which alone settles it now

  void fulfill(Stored<T> result) {
    if (status != Status::Pending) return;
    status = Status::Fulfilled;
    value.emplace(std::move(result));
    settled();
  }

  static void reject(const std::shared_ptr<PromiseState>& state, std::exception_ptr why) {
    if (state->status != Status::Pending) return;
    state->status = Status::Rejected;
#ifdef GS_GC_MODE
    // The C++ library keeps the message of its own errors where the collector finds no
    // reference to it, so one that is to be held on to becomes an Error
    try {
      std::rethrow_exception(why);
    } catch (const Error&) {
    } catch (const std::exception& error) {
      why = std::make_exception_ptr(Error::wrapping(String(error.what())));
    } catch (...) {
    }
#endif
    state->reason = why;
    if (!state->handled) EventLoop::rejected([state] { return state->handled; }, why);
    state->settled();
  }

  /** Queue a reaction for when this settles, or now if it has */
  void subscribe(std::function<void()> reaction) {
    handled = true;
    if (status == Status::Pending) waiting.push_back(std::move(reaction));
    else EventLoop::queueMicrotask(std::move(reaction));
  }

private:
  void settled() {
    for (auto& reaction : waiting) EventLoop::queueMicrotask(std::move(reaction));
    waiting.clear();
    for (auto& twin : twins) twin();
    twins.clear();
    held.clear();
  }
};

/** What was thrown, as the Error a catch is given */
inline Error asError(const std::exception_ptr& reason) {
  try {
    std::rethrow_exception(reason);
  } catch (const Error& error) {
    return error.gs_held();
  } catch (const std::exception& error) {
    return Error(String(error.what()));
  }
}

/** Has fn look at it as the error it is, of whichever class */
template<typename Fn>
void withError(const std::exception_ptr& reason, Fn&& fn) {
  try {
    std::rethrow_exception(reason);
  } catch (const Error& error) {
    fn(error.gs_held());
  } catch (const std::exception& error) {
    fn(Error(String(error.what())));
  }
}

/** What reject() was given, as something to throw */
template<typename X>
std::exception_ptr asReason(const X& given) {
  if constexpr (std::is_same_v<X, std::exception_ptr>) return given;
  // (as the class it is of, however it is being held)
  else if constexpr (requires { given.gs_raise(); }) {
    try { given.gs_raise(); } catch (...) { return std::current_exception(); }
  } else if constexpr (requires { given->gs_raise(); }) {
    try { given->gs_raise(); } catch (...) { return std::current_exception(); }
  }
  else if constexpr (std::is_base_of_v<std::exception, X>) return std::make_exception_ptr(given);
  else if constexpr (requires { *given; requires std::is_base_of_v<std::exception, std::remove_cvref_t<decltype(*given)>>; })
    return std::make_exception_ptr(*given);
  else return std::make_exception_ptr(Error::wrapping(String::from(given)));
}

/** A callback is given the value if it takes one */
template<typename F, typename V>
decltype(auto) react(F& callback, const V& value) {
  if constexpr (std::is_same_v<V, std::monostate>) return callback();
  else if constexpr (requires { callback(value); }) return callback(value);
  else return callback();
}

template<typename F, typename V>
using Reaction = typename Unwrapped<std::remove_cvref_t<decltype(react(std::declval<F&>(), std::declval<const V&>()))>>::type;

} // namespace detail

template<typename T>
class Promise {
public:
  using State = detail::PromiseState<T>;
  using Value = detail::Stored<T>;

  Promise() : state_(std::make_shared<State>()) {}
  Promise(const Promise&) = default;
  Promise& operator=(const Promise&) = default;

  /** A promise of something narrower, or of nothing but a rejection, as one of this */
  template<typename U>
    requires (!std::is_same_v<U, T> && (std::is_void_v<T> || std::is_void_v<U> || std::is_constructible_v<Value, U>))
  Promise(const Promise<U>& other) : Promise() {
    auto state = state_;
    auto from = other.state();
    from->subscribe([state, from] {
      if (from->status == detail::PromiseState<U>::Status::Rejected) return State::reject(state, from->reason);
      if constexpr (std::is_void_v<T>) state->fulfill({});
      else if constexpr (std::is_void_v<U>) state->fulfill(Value{});
      else state->fulfill(Value(*from->value));
    });
  }

  const std::shared_ptr<State>& state() const { return state_; }

  /** Keep something alive until this settles: a closure's captures, an object a method runs on */
  Promise& keep(std::any what) {
    if (state_->status == State::Status::Pending) state_->held.push_back(std::move(what));
    return *this;
  }

  /** Settle as a value says: with it, or, if it is a promise, as that one settles */
  static void resolveWith(const std::shared_ptr<State>& state, const Promise& other) {
    auto from = other.state_;
    state->locked = true;
    from->subscribe([state, from] {
      if (from->status == State::Status::Rejected) State::reject(state, from->reason);
      else state->fulfill(*from->value);
    });
  }

  template<typename F>
  auto then(F onFulfilled) const -> Promise<detail::Reaction<F, Value>> {
    using R = detail::Reaction<F, Value>;
    return chain<R>([onFulfilled](const auto& from, const auto& to) mutable {
      if (from->status == State::Status::Rejected) return detail::PromiseState<R>::reject(to, from->reason);
      Promise<R>::settle(to, [&]() -> decltype(auto) { return detail::react(onFulfilled, *from->value); });
    });
  }

  template<typename F, typename G>
  auto then(F onFulfilled, G onRejected) const -> Promise<detail::Reaction<F, Value>> {
    using R = detail::Reaction<F, Value>;
    return chain<R>([onFulfilled, onRejected](const auto& from, const auto& to) mutable {
      if (from->status == State::Status::Rejected) {
        detail::withError(from->reason, [&](const Error& error) {
          Promise<R>::settle(to, [&]() -> decltype(auto) { return detail::react(onRejected, error); });
        });
      } else {
        Promise<R>::settle(to, [&]() -> decltype(auto) { return detail::react(onFulfilled, *from->value); });
      }
    });
  }

  /** W is what either side gives: `load().catch(() => null)` of a Promise<number> is one of number | null */
  template<typename W = T, typename G>
  Promise<W> catch_(G onRejected) const {
    return chain<W>([onRejected](const auto& from, const auto& to) mutable {
      if (from->status == State::Status::Fulfilled) {
        if constexpr (std::is_same_v<W, T> || std::is_void_v<W>) return to->fulfill(*from->value);
        else if constexpr (std::is_void_v<T>) return to->fulfill(W{});
        else return to->fulfill(W(*from->value));
      }
      detail::withError(from->reason, [&](const Error& error) {
        Promise<W>::settle(to, [&]() -> decltype(auto) { return detail::react(onRejected, error); });
      });
    });
  }

  /** then(f, g) where f and g give different types, W being either */
  template<typename W, typename F, typename G>
  Promise<W> thenEither(F onFulfilled, G onRejected) const {
    return chain<W>([onFulfilled, onRejected](const auto& from, const auto& to) mutable {
      if (from->status == State::Status::Fulfilled) {
        return Promise<W>::settle(to, [&]() -> decltype(auto) { return detail::react(onFulfilled, *from->value); });
      }
      detail::withError(from->reason, [&](const Error& error) {
        Promise<W>::settle(to, [&]() -> decltype(auto) { return detail::react(onRejected, error); });
      });
    });
  }

  template<typename F>
  Promise<T> finally(F onSettled) const {
    return chain<T>([onSettled](const auto& from, const auto& to) mutable {
      auto pass = [from, to] {
        if (from->status == State::Status::Rejected) State::reject(to, from->reason);
        else to->fulfill(*from->value);
      };
      try {
        if constexpr (detail::IsPromise<std::remove_cvref_t<decltype(onSettled())>>::value) {
          // what it returns is waited for, and only its failure changes anything
          auto first = onSettled().state();
          first->subscribe([first, to, pass] {
            if (first->status == decltype(first->status)::Rejected) State::reject(to, first->reason);
            else pass();
          });
        } else {
          onSettled();
          pass();
        }
      } catch (...) {
        State::reject(to, std::current_exception());
      }
    });
  }

  /** Settle with what a callback gives, or with what it throws */
  template<typename F>
  static void settle(const std::shared_ptr<State>& state, F&& produce) {
    using Given = std::remove_cvref_t<decltype(produce())>;
    try {
      if constexpr (detail::IsPromise<Given>::value) {
        resolveWith(state, Promise(produce()));
      } else if constexpr (std::is_void_v<Given>) {
        produce();
        state->fulfill(Value{});
      } else if constexpr (std::is_void_v<T>) {
        produce();
        state->fulfill({});
      } else if constexpr (std::is_same_v<Given, std::nullptr_t> &&
                           (!std::is_constructible_v<Value, std::nullptr_t> || requires(Value v) { v.has_value(); })) {
        produce();
        state->fulfill(Value{});  // null, for what may be a number (an optional<bool> made from it is false)
      } else {
        state->fulfill(Value(produce()));
      }
    } catch (...) {
      State::reject(state, std::current_exception());
    }
  }

  struct Awaiter {
    std::shared_ptr<State> state;

    bool await_ready() const noexcept { return false; }
    void await_suspend(std::coroutine_handle<> waiting) {
      state->subscribe([waiting] { waiting.resume(); });
    }
    auto await_resume() {
      if (state->status == State::Status::Rejected) std::rethrow_exception(state->reason);
      if constexpr (!std::is_void_v<T>) return Value(*state->value);
    }
  };

  Awaiter operator co_await() const { return Awaiter{state_}; }

  std::string gs_inspect(Inspector& in, int depth) const {
    if (state_->status == State::Status::Pending) return "Promise { <pending> }";
    if (state_->status == State::Status::Rejected) return "Promise { <rejected> " + in.value(detail::asError(state_->reason), depth + 1) + " }";
    if constexpr (std::is_void_v<T>) return "Promise { undefined }";
    else return "Promise { " + in.value(*state_->value, depth + 1) + " }";
  }

  // --- What makes an async function: its coroutine's promise ---

  template<typename P>
  struct Coroutine {
    std::shared_ptr<State> state = std::make_shared<State>();

    std::suspend_never initial_suspend() noexcept { return {}; }
    std::suspend_never final_suspend() noexcept { return {}; }
    void unhandled_exception() { State::reject(state, std::current_exception()); }

    template<typename U>
    auto await_transform(const Promise<U>& promise) { return promise.operator co_await(); }

    /** The other things that are waited for (a step of an async generator) go as they are */
    template<typename A>
      requires (!detail::IsPromise<std::remove_cvref_t<A>>::value &&
                (requires(A a) { a.await_ready(); } || requires(A a) { std::forward<A>(a).operator co_await(); }))
    decltype(auto) await_transform(A&& awaitable) { return std::forward<A>(awaitable); }

    /** await of what may be a promise, or not: T | Promise<T> */
    template<typename V>
      requires detail::MayBePromise<std::remove_cvref_t<V>>::value
    auto await_transform(V&& value) {
      return detail::settled(std::remove_cvref_t<V>(std::forward<V>(value))).operator co_await();
    }

    /** await of a value that is no promise still waits a turn */
    template<typename V>
      requires (!detail::MayBePromise<std::remove_cvref_t<V>>::value && !detail::IsPromise<std::remove_cvref_t<V>>::value &&
                !requires(V v) { v.await_ready(); } && !requires(V v) { std::forward<V>(v).operator co_await(); })
    auto await_transform(V&& value) {
      Promise<std::remove_cvref_t<V>> promise;
      promise.state()->fulfill(std::forward<V>(value));
      return promise.operator co_await();
    }
  };

  struct ValueCoroutine : Coroutine<ValueCoroutine> {
    Promise get_return_object() { return Promise(this->state); }
    void return_value(Value value) { this->state->fulfill(std::move(value)); }
    void return_value(const Promise& other) { resolveWith(this->state, other); }
  };

  struct VoidCoroutine : Coroutine<VoidCoroutine> {
    Promise get_return_object() { return Promise(this->state); }
    void return_void() { this->state->fulfill({}); }
  };

  using promise_type = std::conditional_t<std::is_void_v<T>, VoidCoroutine, ValueCoroutine>;

  explicit Promise(std::shared_ptr<State> state) : state_(std::move(state)) {}

private:
  std::shared_ptr<State> state_;

  template<typename R, typename F>
  Promise<R> chain(F react) const {
    Promise<R> next;
    auto from = state_;
    auto to = next.state();
    from->subscribe([from, to, react]() mutable { react(from, to); });
    return next;
  }
};

/** An async closure: the closure lives as long as a call of it is under way, as its captures must */
template<typename F>
class AsyncClosure {
public:
  explicit AsyncClosure(F body) : body_(std::make_shared<F>(std::move(body))) {}

  template<typename... A>
  auto operator()(A&&... args) const -> decltype(std::declval<F&>()(std::forward<A>(args)...)) {
    auto promise = (*body_)(std::forward<A>(args)...);
    promise.keep(body_);
    return promise;
  }

private:
  std::shared_ptr<F> body_;
};

template<typename F>
AsyncClosure<F> asyncClosure(F body) { return AsyncClosure<F>(std::move(body)); }

/** An async method's promise, with the object it runs on kept alive for as long */
template<typename T>
Promise<T> keeping(Counted<void> object, Promise<T> promise) {
  promise.keep(std::move(object));
  return promise;
}

// --- Promise.resolve, reject, and new Promise ---

template<typename T, typename V>
Promise<T> resolved(V&& value) {
  if constexpr (detail::IsPromise<std::remove_cvref_t<V>>::value) return value;
  else {
    Promise<T> promise;
    if constexpr (std::is_void_v<T>) promise.state()->fulfill({});
    else promise.state()->fulfill(detail::Stored<T>(std::forward<V>(value)));
    return promise;
  }
}

template<typename T>
Promise<T> resolved() {
  Promise<T> promise;
  promise.state()->fulfill({});
  return promise;
}

template<typename T, typename X>
Promise<T> rejected(const X& reason) {
  Promise<T> promise;
  detail::PromiseState<T>::reject(promise.state(), detail::asReason(reason));
  return promise;
}

/** The resolve a new Promise hands its executor. Only the first of resolve and reject counts */
template<typename T>
struct Resolver {
  std::shared_ptr<detail::PromiseState<T>> state;

  void operator()() const {
    if (!state->locked) state->fulfill(detail::Stored<T>{});
  }
  template<typename V>
  void operator()(V&& value) const {
    if (state->locked) return;
    if constexpr (detail::IsPromise<std::remove_cvref_t<V>>::value) Promise<T>::resolveWith(state, value);
    else if constexpr (std::is_void_v<T>) state->fulfill({});
    else state->fulfill(detail::Stored<T>(std::forward<V>(value)));
  }
};

template<typename T>
struct Rejecter {
  std::shared_ptr<detail::PromiseState<T>> state;

  void operator()() const { (*this)(Error(String("undefined"))); }
  template<typename X>
  void operator()(const X& reason) const {
    if (!state->locked) detail::PromiseState<T>::reject(state, detail::asReason(reason));
  }
};

template<typename T, typename F>
Promise<T> makePromise(F executor) {
  Promise<T> promise;
  Resolver<T> resolve{promise.state()};
  Rejecter<T> reject{promise.state()};
  try {
    if constexpr (requires { executor(resolve, reject); }) executor(resolve, reject);
    else if constexpr (requires { executor(resolve); }) executor(resolve);
    else executor();
  } catch (...) {
    reject(std::current_exception());
  }
  return promise;
}

#if !defined(__wasi__)
/** Work done on a thread of its own, whose result settles a promise on the loop's */
template<typename T, typename F>
Promise<T> inBackground(F work) {
  Promise<T> promise;
  auto state = promise.state();
  EventLoop::inBackground([state, work]() -> EventLoop::Task {
    try {
      auto result = std::make_shared<T>(work());
      return [state, result] { state->fulfill(std::move(*result)); };
    } catch (...) {
      auto reason = std::current_exception();
      return [state, reason] { detail::PromiseState<T>::reject(state, reason); };
    }
  });
  return promise;
}
#endif

// --- The combinators: the promises are all under way, and are waited for together ---

namespace detail {
/** Call back with each promise's state as it settles */
template<typename T, typename F>
void whenSettled(const Promise<T>& promise, F then) {
  auto state = promise.state();
  state->subscribe([state, then]() mutable { then(*state); });
}

template<typename T, typename F>
void eachSettled(const Array<Promise<T>>& promises, F then) {
  for (int i = 0; i < promises.length(); i++) {
    whenSettled(promises.get_or_default(i), [then, i](auto& state) mutable { then(state, i); });
  }
}
} // namespace detail

template<typename T>
auto promiseAll(const Array<Promise<T>>& promises) {
  using Result = std::conditional_t<std::is_void_v<T>, void, Array<detail::Stored<T>>>;
  Promise<Result> all;
  auto to = all.state();
  int count = static_cast<int>(promises.length());
  auto values = std::make_shared<std::vector<std::optional<detail::Stored<T>>>>(count);
  auto left = std::make_shared<int>(count);
  auto finish = [to, values] {
    if constexpr (std::is_void_v<T>) to->fulfill({});
    else {
      Array<T> results;
      for (auto& value : *values) results.push(std::move(*value));
      to->fulfill(std::move(results));
    }
  };
  if (count == 0) finish();
  detail::eachSettled(promises, [to, values, left, finish](auto& state, int i) {
    using State = std::remove_cvref_t<decltype(state)>;
    if (state.status == State::Status::Rejected) return detail::PromiseState<Result>::reject(to, state.reason);
    (*values)[i] = *state.value;
    if (--*left == 0) finish();
  });
  return all;
}

/** Promise.all([a, b, c]): a tuple of what each gives */
template<typename Tuple, typename... P>
Promise<Tuple> promiseAllOf(P... promises) {
  Promise<Tuple> all;
  auto to = all.state();
  auto results = std::make_shared<Tuple>();
  auto left = std::make_shared<int>(sizeof...(P));
  [&]<size_t... I>(std::index_sequence<I...>) {
    (detail::whenSettled(promises, [to, results, left](auto& state) {
      using State = std::remove_cvref_t<decltype(state)>;
      if (state.status == State::Status::Rejected) return detail::PromiseState<Tuple>::reject(to, state.reason);
      std::get<I>(*results) = *state.value;
      if (--*left == 0) to->fulfill(std::move(*results));
    }), ...);
  }(std::index_sequence_for<P...>{});
  return all;
}

/** One entry of what Promise.allSettled gives */
template<typename T>
struct Settled {
  String status;
  detail::Stored<T> value{};
  Error reason;

  std::string gs_inspect(Inspector& in, int depth) const {
    bool fulfilled = status == String("fulfilled");
    return in.object("", depth, [&](Inspector::Entries& out) {
      in.field(out, "status", status, depth);
      if (!fulfilled) in.field(out, "reason", reason, depth);
      else if constexpr (std::is_void_v<T>) out.push_back("value: undefined");
      else in.field(out, "value", value, depth);
    });
  }
};

template<typename T>
Promise<Array<Settled<T>>> allSettled(const Array<Promise<T>>& promises) {
  Promise<Array<Settled<T>>> all;
  auto to = all.state();
  int count = static_cast<int>(promises.length());
  auto entries = std::make_shared<std::vector<Settled<T>>>(count);
  auto left = std::make_shared<int>(count);
  if (count == 0) to->fulfill(Array<Settled<T>>());
  detail::eachSettled(promises, [to, entries, left](auto& state, int i) {
    using State = std::remove_cvref_t<decltype(state)>;
    Settled<T>& entry = (*entries)[i];
    if (state.status == State::Status::Rejected) {
      entry.status = String("rejected");
      entry.reason = detail::asError(state.reason);
    } else {
      entry.status = String("fulfilled");
      entry.value = *state.value;
    }
    if (--*left == 0) {
      Array<Settled<T>> results;
      for (auto& each : *entries) results.push(std::move(each));
      to->fulfill(std::move(results));
    }
  });
  return all;
}

/** Promise.race: as the first to settle does */
template<typename T>
Promise<T> race(const Array<Promise<T>>& promises) {
  Promise<T> first;
  auto to = first.state();
  detail::eachSettled(promises, [to](auto& state, int) {
    using State = std::remove_cvref_t<decltype(state)>;
    if (state.status == State::Status::Rejected) detail::PromiseState<T>::reject(to, state.reason);
    else to->fulfill(*state.value);
  });
  return first;
}

/** Promise.any: the first to be fulfilled, or a rejection when every one has been rejected */
template<typename T>
Promise<T> any(const Array<Promise<T>>& promises) {
  Promise<T> first;
  auto to = first.state();
  auto left = std::make_shared<int>(static_cast<int>(promises.length()));
  auto none = [to] {
    detail::PromiseState<T>::reject(to, std::make_exception_ptr(
      Error(String("All promises were rejected"), String("AggregateError"))));
  };
  if (*left == 0) none();
  detail::eachSettled(promises, [to, left, none](auto& state, int) {
    using State = std::remove_cvref_t<decltype(state)>;
    if (state.status == State::Status::Fulfilled) to->fulfill(*state.value);
    else if (--*left == 0) none();
  });
  return first;
}

/** T | Promise<T> of a template, whose T may be void */
template<typename T> struct AwaitableOf { using type = Union<T, Promise<T>>; };
template<> struct AwaitableOf<void> { using type = std::optional<Promise<void>>; };
template<typename T> using Awaitable = typename AwaitableOf<T>::type;

namespace detail {

/** Waits for the one the union holds, if it is a promise */
template<std::size_t I, typename R, typename U>
Promise<R> settledFrom(U value) {
  if constexpr (I + 1 < std::variant_size_v<typename U::variant>) {
    if (value.index() != I) co_return co_await settledFrom<I + 1, R>(std::move(value));
  }
  using Held = std::variant_alternative_t<I, typename U::variant>;
  if constexpr (std::is_same_v<Held, Promise<void>>) {
    co_await std::get<I>(value);
    co_return R{};
  } else if constexpr (IsPromise<Held>::value) co_return R(co_await std::get<I>(value));
  else co_return R(std::get<I>(value));
}

template<typename V>
Promise<typename AwaitedOf<V>::type> settled(V value) {
  using R = typename AwaitedOf<V>::type;
  if constexpr (requires { value.has_value(); }) {
    if constexpr (std::is_void_v<R>) {
      if (value.has_value()) co_await *value;
    } else {
      if (!value.has_value()) co_return R{};
      co_return R(co_await *value);
    }
  } else co_return co_await settledFrom<0, R>(std::move(value));
}

} // namespace detail

/** `load() as Promise<string>`, of a Promise<string | number>: it settles at the same moment, as what it is said to be */
template<typename T, typename U>
Promise<T> promiseAs(const Promise<U>& promise) {
  Promise<T> made;
  auto to = made.state();
  auto from = promise.state();
  // (a rejection is for the one that is used from here on to handle)
  from->handled = true;
  auto settle = [to](const detail::PromiseState<U>& as) {
    if (as.status == detail::PromiseState<U>::Status::Rejected) return detail::PromiseState<T>::reject(to, as.reason);
    try { to->fulfill(refine<T>(*as.value)); }
    catch (...) { detail::PromiseState<T>::reject(to, std::current_exception()); }
  };
  if (from->status == detail::PromiseState<U>::Status::Pending) from->twins.push_back([settle, state = from.get()] { settle(*state); });
  else settle(*from);
  return made;
}

/** The statements of a module that awaits: an async function that main() calls */
template<typename F>
void runAsync(F body) {
  auto promise = body();
  promise.state()->handled = false;
}

} // namespace gs
