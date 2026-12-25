#pragma once

/**
 * Iteration by position, for both memory modes.
 *
 * A loop body may change the collection it walks, which can move its storage.
 * These ranges hold a position instead of a pointer into it, and hand out
 * copies of the elements. As in TypeScript, elements added during a for-of
 * loop are visited and deleted ones are not.
 */

#include "shared/counted.hpp"
#include <cstddef>
#include <memory>
#include <utility>

namespace gs {

template<typename T> class Array;
template<typename K, typename V> class Map;
template<typename T> class Set;

/**
 * How many loops are walking a map or set. While there are any, deleted
 * entries keep their slots, so that positions stay put. Handles to the same
 * map or set share one count.
 */
struct Iterations {
  mutable int count = 0;

  bool active() const { return count > 0; }
};

struct IterationEnd {};

/** An array, by index. Holds its own handle, so the loop keeps the array */
template<typename T>
class ArrayRange {
public:
  explicit ArrayRange(const Array<T>& array) : array_(array) {}

  struct iterator {
    ArrayRange* range;
    std::size_t index;

    auto operator*() const { return range->array_.get_or_default(static_cast<int>(index)); }
    iterator& operator++() { ++index; return *this; }
    bool operator!=(IterationEnd) const {
      return index < static_cast<std::size_t>(range->array_.length());
    }
  };

  iterator begin() { return iterator{this, 0}; }
  IterationEnd end() { return {}; }

private:
  Array<T> array_;
};

/**
 * A map or set, by slot, skipping the deleted ones. Holds its own handle, so
 * the loop keeps the collection
 */
template<typename C>
class SlotRange {
public:
  explicit SlotRange(const C& table) : table_(table) { ++table_.iterations().count; }
  ~SlotRange() { --table_.iterations().count; }
  SlotRange(const SlotRange&) = delete;
  SlotRange& operator=(const SlotRange&) = delete;

  struct iterator {
    SlotRange* range;
    std::size_t index;

    auto operator*() const { return range->table_.slot(index); }
    iterator& operator++() { ++index; return *this; }
    bool operator!=(IterationEnd) {
      while (index < range->table_.slots() && !range->table_.live(index)) ++index;
      return index < range->table_.slots();
    }
  };

  iterator begin() { return iterator{this, 0}; }
  IterationEnd end() { return {}; }

private:
  C table_;
};

// All three, or the fallback below would be the better match for some arrays
template<typename T>
ArrayRange<T> iterate(Array<T>& array) { return ArrayRange<T>(array); }
template<typename T>
ArrayRange<T> iterate(const Array<T>& array) { return ArrayRange<T>(array); }
template<typename T>
ArrayRange<T> iterate(Array<T>&& array) { return ArrayRange<T>(array); }

template<typename K, typename V>
SlotRange<Map<K, V>> iterate(Map<K, V>& map) { return SlotRange<Map<K, V>>(map); }
template<typename K, typename V>
SlotRange<Map<K, V>> iterate(const Map<K, V>& map) { return SlotRange<Map<K, V>>(map); }
template<typename K, typename V>
SlotRange<Map<K, V>> iterate(Map<K, V>&& map) { return SlotRange<Map<K, V>>(map); }

template<typename T>
SlotRange<Set<T>> iterate(Set<T>& set) { return SlotRange<Set<T>>(set); }
template<typename T>
SlotRange<Set<T>> iterate(const Set<T>& set) { return SlotRange<Set<T>>(set); }
template<typename T>
SlotRange<Set<T>> iterate(Set<T>&& set) { return SlotRange<Set<T>>(set); }

/** Anything else is walked as it is. A temporary is kept for the whole loop */
template<typename C>
C iterate(C&& other) { return std::forward<C>(other); }

/** A generator method's items, with the object it belongs to kept alive for as long */
template<typename G>
G holding(Counted<void> keep, G inner) {
  for (auto&& item : inner) co_yield item;
}

/** A function* inside another: the closure lives as long as what a call of it gives is read, as its captures must */
template<typename F>
class GeneratorClosure {
public:
  explicit GeneratorClosure(F body) : body_(makeCounted<F>(std::move(body))) {}

  template<typename... A>
  auto operator()(A&&... args) const -> decltype(std::declval<F&>()(std::forward<A>(args)...)) {
    using G = decltype(std::declval<F&>()(std::forward<A>(args)...));
    if constexpr (requires(G g) { g.end(); g.begin().await_ready(); }) return holdingAsync(body_, (*body_)(std::forward<A>(args)...));
    else return holding(body_, (*body_)(std::forward<A>(args)...));
  }

private:
  template<typename G>
  static G holdingAsync(Counted<void> keep, G inner) {
    for (auto it = co_await inner.begin(); it != inner.end(); co_await ++it) co_yield *it;
  }

  Counted<F> body_;
};

template<typename F>
GeneratorClosure<F> generatorClosure(F body) { return GeneratorClosure<F>(std::move(body)); }

} // namespace gs
