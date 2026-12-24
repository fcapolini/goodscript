#pragma once

// Iterable<T> for both memory modes: anything that can be walked, its kind forgotten.
// Include after array.hpp and map.hpp.
#include "../gs_iterate.hpp"
#include <functional>
#include <memory>
#include <optional>
#include <utility>

namespace gs {

/**
 * An array, set, map, string or generator, as something to loop over. Each loop
 * asks for the items anew and takes them one at a time, so changes made to a
 * collection are seen and a generator may go on forever. A generator is used up
 * by the first loop.
 */
template<typename T>
class Iterable {
public:
  /** The next item, or nothing at the end */
  using Next = std::function<std::optional<T>()>;
  using Open = std::function<Next()>;

  Iterable() : open_([] { return Next([] { return std::optional<T>(); }); }) {}
  explicit Iterable(Open open) : open_(std::move(open)) {}

  struct iterator {
    Next next;
    std::optional<T> item;

    const T& operator*() const { return *item; }
    iterator& operator++() { item = next(); return *this; }
    bool operator!=(IterationEnd) const { return item.has_value(); }
  };

  Next opened() const { return open_(); }

  iterator begin() const {
    iterator it{open_(), std::nullopt};
    ++it;
    return it;
  }
  IterationEnd end() const { return {}; }

private:
  Open open_;
};

namespace detail {
/** The items of a range, one for each call. It is moved on only when the next is asked for */
template<typename T, typename R>
typename Iterable<T>::Next walkRange(std::shared_ptr<R> range) {
  struct State {
    std::shared_ptr<R> range;
    decltype(range->begin()) position;
    bool started = false;
    bool done = false;
  };
  auto state = std::shared_ptr<State>(new State{range, range->begin()});
  return [state]() -> std::optional<T> {
    if (state->done) return std::nullopt;
    if (state->started) ++state->position;
    state->started = true;
    if (!(state->position != state->range->end())) {
      state->done = true;
      return std::nullopt;
    }
    return std::optional<T>(T(*state->position));
  };
}
}  // namespace detail

template<typename T>
Iterable<T> iterable(const Iterable<T>& source) { return source; }

template<typename T, typename U>
Iterable<T> iterable(const Array<U>& source) {
  return Iterable<T>([source] { return detail::walkRange<T>(std::make_shared<ArrayRange<U>>(source)); });
}

template<typename T, typename U>
Iterable<T> iterable(const Set<U>& source) {
  return Iterable<T>([source] { return detail::walkRange<T>(std::make_shared<SlotRange<Set<U>>>(source)); });
}

template<typename T, typename K, typename V>
Iterable<T> iterable(const Map<K, V>& source) {
  return Iterable<T>([source] { return detail::walkRange<T>(std::make_shared<SlotRange<Map<K, V>>>(source)); });
}

/** A string is walked a code point at a time */
template<typename T>
Iterable<T> iterable(const String& text) {
  return Iterable<T>([text] {
    return typename Iterable<T>::Next([text, i = 0]() mutable -> std::optional<T> {
      int n = text.length();
      if (i >= n) return std::nullopt;
      int unit = text.charCodeAt(i);
      if (unit >= 0xD800 && unit < 0xDC00 && i + 1 < n) {
        int low = text.charCodeAt(i + 1);
        if (low >= 0xDC00 && low < 0xE000) {
          i += 2;
          return std::optional<T>(text.substring(i - 2, i));
        }
      }
      return std::optional<T>(text.charAt(i++));
    });
  });
}

/** A generator is walked once: the first loop has it */
template<typename T, typename G>
  requires requires { typename std::remove_cvref_t<G>::promise_type; }
Iterable<T> iterable(G&& source) {
  auto kept = std::make_shared<std::remove_cvref_t<G>>(std::move(source));
  auto taken = std::make_shared<bool>(false);
  return Iterable<T>([kept, taken] {
    if (*taken) return typename Iterable<T>::Next([] { return std::optional<T>(); });
    *taken = true;
    return detail::walkRange<T>(kept);
  });
}

/** What may be missing stays so */
template<typename T, typename U>
std::optional<Iterable<T>> iterable(const std::optional<U>& source) {
  if (!source) return std::nullopt;
  return iterable<T>(*source);
}

/** An object with [Symbol.iterator](): each loop calls it again */
template<typename T, typename Make>
Iterable<T> iterableFrom(Make make) {
  return Iterable<T>([make] { return iterable<T>(make()).opened(); });
}

}  // namespace gs
