#pragma once

// Array for both memory modes. The runtime of the mode defines gs::detail::ArrayMemory
// (see vec.hpp) and has String complete before including this.
#include "../gs_iterate.hpp"
#include "vec.hpp"
#include "truthy.hpp"
#include <algorithm>
#include <cmath>
#include <functional>
#include <optional>
#include <sstream>
#include <stdexcept>
#include <type_traits>
#include <vector>

namespace gs {

class AnyObject;  // any value at all: dynamic.hpp


/**
 * GoodScript Array class - TypeScript-compatible array wrapper
 * 
 * A TypeScript/JavaScript-like API on a growable vector (detail::Vec).
 *
 * An Array is a handle: copying one shares the elements, as in TypeScript, and
 * the last holder destroys them (or the collector does). Methods that change the elements are const, as
 * they would be through a pointer. Use slice() for a copy. No move is declared,
 * so a moved-from Array still has storage.
 */
namespace detail {
/** A callback of map, filter and the like, given the element and, if it takes them, its index and the array */
template<typename Fn, typename T, typename A>
decltype(auto) visitElement(Fn& callback, const T& element, std::size_t index, const A& all) {
  if constexpr (requires { callback(element, static_cast<int>(index), all); }) return callback(element, static_cast<int>(index), all);
  else if constexpr (requires { callback(element, static_cast<int>(index)); }) return callback(element, static_cast<int>(index));
  else if constexpr (requires { callback(element); }) return callback(element);
  // () => x: as in JavaScript, what a callback does not name it is not given
  else return callback();
}

/**
 * What some arrays of strings also know: one a regular expression made, where the match
 * was and in what; one a template tag is given, its text as written
 */
template<typename T> struct MatchInfo {};
template<> struct MatchInfo<String> {
  ArrayMemory::Handle<Vec<String>> raw_{nullptr};
  int matchIndex_ = -1;
  String matchInput_;
  std::function<int(const std::u16string&)> matchNames_;  // the number of a group of a name, or -1
  std::function<std::vector<std::pair<std::u16string, int>>()> matchList_;  // the named groups
};
}  // namespace detail

namespace detail {
/** What concat() would add the elements of: an array, or one of several types that may be one */
template<typename E> constexpr bool mayBeArray = requires(const E& e) { e.get_or_default(0); };
template<template<typename...> class Of, typename... Ts>
  requires (!requires(const Of<Ts...>& e) { e.get_or_default(0); })
constexpr bool mayBeArray<Of<Ts...>> = (mayBeArray<Ts> || ...);
}  // namespace detail

namespace detail {
/** Throws the TypeError of reduce() of nothing (defined in shared/error.hpp, once Error is) */
[[noreturn]] void throwEmptyReduce();
/** Throws the RangeError of a length an array cannot have (defined there too) */
[[noreturn]] void throwInvalidLength();
}  // namespace detail

template<typename T>
class Array : public detail::MatchInfo<T> {
  // Allow all Array instantiations to access each other's private members
  // This is needed for map() which creates Array<R> from Array<T>
  template<typename U>
  friend class Array;

private:
  detail::ArrayMemory::Handle<detail::Vec<T>> impl_;

public:
  /** `strings.raw` of a template tag: the pieces of text as written */
  Array rawStrings() const requires std::is_same_v<T, String> {
    Array raw;
    if (this->raw_) raw.impl_ = this->raw_;
    return raw;
  }
  Array withRaw(const Array& raw) const requires std::is_same_v<T, String> {
    Array strings = *this;
    strings.raw_ = raw.impl_;
    return strings;
  }

  /** `m.index` and `m.input` of the result of exec and match */
  int matchIndex() const requires std::is_same_v<T, String> { return this->matchIndex_; }
  String matchInput() const requires std::is_same_v<T, String> { return this->matchInput_; }
  void setMatch(int index, const String& input, std::function<int(const std::u16string&)> names) requires std::is_same_v<T, String> {
    this->matchIndex_ = index;
    this->matchInput_ = input;
    this->matchNames_ = std::move(names);
  }
  /** `m.groups !== undefined`: the pattern names a group */
  bool matchHasGroups() const requires std::is_same_v<T, String> { return this->matchList_ && !this->matchList_().empty(); }
  /** `m.groups` as a whole: the named groups, by name */
  template<typename M = Map<String, String>>
  M matchGroups() const requires std::is_same_v<T, String> {
    M groups;
    if (this->matchList_) {
      for (const auto& entry : this->matchList_()) {
        int number = entry.second;
        groups.set(String(entry.first.c_str()), number >= 0 && number < length() ? (*this).get_or_default(number) : String(""));
      }
    }
    return groups;
  }
  /** `m.groups.name`: the group of that name, which reads as "" when there is none */
  String matchGroup(const String& name) const requires std::is_same_v<T, String> {
    int number = this->matchNames_ ? this->matchNames_(std::u16string(name.view())) : -1;
    return number >= 0 && number < length() ? (*this).get_or_default(number) : String("");
  }

  // Type aliases for STL compatibility
  using value_type = T;
  using iterator = typename detail::Vec<T>::iterator;
  using const_iterator = typename detail::Vec<T>::const_iterator;
  
  // Constructors
  Array() = default;
  Array(std::initializer_list<T> init) { impl_->insert(impl_->end(), init.begin(), init.end()); }
  explicit Array(int size) { impl_->resize(static_cast<size_t>(size)); }
  Array(int size, const T& value) { impl_->resize(static_cast<size_t>(size), value); }
  Array(const std::vector<T>& vec) { impl_->insert(impl_->end(), vec.begin(), vec.end()); }

  // Given where an array of anything is wanted: a new one, of the same elements
  template<typename U>
    requires (std::is_same_v<T, AnyObject> && !std::is_same_v<U, AnyObject>)
  Array(const Array<U>& other) {
    impl_->reserve(other.length());
    for (int i = 0; i < other.length(); ++i) impl_->push_back(T::of(other.get_or_default(i)));
  }

  // Copying and assigning share the storage
  Array(const Array& other) = default;
  Array& operator=(const Array& other) = default;
  
  // TypeScript/JavaScript Array API
  
  /**
   * Returns the number of elements in the array
   * Equivalent to TypeScript: arr.length
   */
  int length() const {
    return static_cast<int>(impl_->size());
  }
  
  /**
   * xs.length = n: what is past the new end is let go of, and a longer array is filled up with the
   * default value of its type. Gives n, as the value of the assignment.
   */
  double setLength(double newLength) const {
    if (!(newLength >= 0 && newLength <= 4294967295.0 && newLength == std::floor(newLength))) detail::throwInvalidLength();
    impl_->resize(static_cast<size_t>(newLength));
    return newLength;
  }
  
  /**
   * Adds one or more elements to the end of the array
   * Equivalent to TypeScript: arr.push(element)
   * Returns the new length
   */
  int push(const T& element) const {
    impl_->push_back(element);
    return static_cast<int>(impl_->size());
  }
  
  int push(T&& element) const {
    impl_->push_back(std::move(element));
    return static_cast<int>(impl_->size());
  }
  
  // xs.push(...ys) appends every element of ys, and returns the new length
  int pushAll(const Array<T>& other) const {
    impl_->insert(impl_->end(), other.impl_->begin(), other.impl_->end());
    return static_cast<int>(impl_->size());
  }

  // push(a, b, ...) appends in order and returns the new length
  template <typename... Rest>
  int push(const T& first, const T& second, const Rest&... rest) const {
    push(first);
    return push(second, rest...);
  }

  // unshift(a, b, ...) puts them at the front in the order given
  template <typename... Rest>
  int unshift(const T& first, const T& second, const Rest&... rest) const {
    unshift(second, rest...);
    return unshift(first);
  }

  // STL compatibility aliases for std::back_inserter and algorithms
  void push_back(const T& element) const {
    impl_->push_back(element);
  }
  
  void push_back(T&& element) const {
    impl_->push_back(std::move(element));
  }
  
  size_t size() const {
    return impl_->size();
  }
  
  /**
   * Resizes the array to contain the specified number of elements
   * If the new size is larger, new elements are value-initialized
   * Equivalent to C++: vector.resize(count)
   */
  void resize(size_t count) const {
    impl_->resize(count);
  }
  
  void resize(size_t count, const T& value) const {
    impl_->resize(count, value);
  }
  
  /**
   * Reserves capacity for at least the specified number of elements
   * Equivalent to C++: vector.reserve(capacity)
   * This is a performance optimization to avoid reallocations during push()
   */
  void reserve(size_t capacity) const {
    impl_->reserve(capacity);
  }
  
  /**
   * Returns the current capacity (number of elements that can be stored without reallocation)
   */
  size_t capacity() const {
    return impl_->capacity();
  }
  
  /**
   * Removes the last element from the array and returns it
   * Equivalent to TypeScript: arr.pop()
   */
  T pop() const {
    if (impl_->empty()) {
      return T{};
    }
    T value = std::move(impl_->back());
    impl_->pop_back();
    return value;
  }
  
  /**
   * Removes the first element from the array and returns it
   * Equivalent to TypeScript: arr.shift()
   */
  T shift() const {
    if (impl_->empty()) {
      return T{};
    }
    T value = std::move(impl_->front());
    impl_->erase(impl_->begin());
    return value;
  }
  
  /** pop() and shift() for a destination that can hold "nothing" */
  template<typename Found = Maybe<T>>
  Found try_pop() const {
    if (impl_->empty()) return Found();
    return pop();
  }
  
  template<typename Found = Maybe<T>>
  Found try_shift() const {
    if (impl_->empty()) return Found();
    return shift();
  }
  
  /**
   * Adds one or more elements to the beginning of the array
   * Equivalent to TypeScript: arr.unshift(element)
   * Returns the new length
   */
  int unshift(const T& element) const {
    impl_->insert(impl_->begin(), element);
    return static_cast<int>(impl_->size());
  }
  
  int unshift(T&& element) const {
    impl_->insert(impl_->begin(), std::move(element));
    return static_cast<int>(impl_->size());
  }
  
  /** arr.fill(value, start, end): every element from start up to end becomes value */
  Array<T> fill(const T& value, std::optional<int> start = std::nullopt, std::optional<int> end = std::nullopt) const {
    int len = static_cast<int>(impl_->size());
    int from = !start ? 0 : *start < 0 ? std::max(0, len + *start) : std::min(*start, len);
    int to = !end ? len : *end < 0 ? std::max(0, len + *end) : std::min(*end, len);
    for (int i = from; i < to; ++i) (*impl_)[static_cast<size_t>(i)] = value;
    return *this;
  }

  /**
   * Returns a shallow copy of a portion of the array.
   * Equivalent to TypeScript: arr.slice(start, end)
   */
  Array<T> slice(std::optional<int> start = std::nullopt, std::optional<int> end = std::nullopt) const {
    int len = static_cast<int>(impl_->size());
    
    // Handle negative indices
    int startIdx = start.has_value()
      ? (start.value() < 0 ? std::max(0, len + start.value()) : std::min(start.value(), len))
      : 0;
    int endIdx = end.has_value() 
      ? (end.value() < 0 ? std::max(0, len + end.value()) : std::min(end.value(), len))
      : len;
    
    if (startIdx >= endIdx) {
      return Array<T>();
    }
    
    Array<T> result;
    result.impl_->insert(result.impl_->end(), impl_->begin() + startIdx, impl_->begin() + endIdx);
    return result;
  }
  
  /**
   * Changes the contents of the array by removing or replacing elements
   * Equivalent to TypeScript: arr.splice(start, deleteCount, ...items)
   */
  Array<T> splice(int start, int deleteCount) const {
    int len = static_cast<int>(impl_->size());
    int startIdx = start < 0 ? std::max(0, len + start) : std::min(start, len);
    int actualDeleteCount = std::max(0, std::min(deleteCount, len - startIdx));
    
    Array<T> deleted;
    if (actualDeleteCount > 0) {
      auto startIt = impl_->begin() + startIdx;
      auto endIt = startIt + actualDeleteCount;
      deleted.impl_->insert(deleted.impl_->end(), startIt, endIt);
      impl_->erase(startIt, endIt);
    }
    
    return deleted;
  }
  
  /** splice(start): everything from there on */
  Array<T> splice(int start) const { return splice(start, static_cast<int>(impl_->size())); }

  // splice(start, deleteCount, a, b, ...) also puts the items in the gap
  template <typename... Items>
  Array<T> splice(int start, int deleteCount, const Items&... items) const {
    static_assert(sizeof...(Items) > 0);
    Array<T> deleted = splice(start, deleteCount);
    int len = static_cast<int>(impl_->size());
    int at = start < 0 ? std::max(0, len + start) : std::min(start, len);
    const T added[] = { static_cast<T>(items)... };
    impl_->insert(impl_->begin() + at, added, added + sizeof...(Items));
    return deleted;
  }

  /**
   * Creates a new array with the results of calling a function for every element
   * Equivalent to TypeScript: arr.map(callback)
   */
  template<typename Fn>
  auto map(Fn&& callback) const -> Array<std::remove_cvref_t<decltype(detail::visitElement(callback, std::declval<const T&>(), 0, *this))>> {
    const Array self = *this;
    using ResultType = std::remove_cvref_t<decltype(detail::visitElement(callback, std::declval<const T&>(), 0, *this))>;
    Array<ResultType> result;
    result.impl_->reserve(self.impl_->size());
    
    for (std::size_t i = 0, n = self.impl_->size(); i < n && i < self.impl_->size(); ++i) {
      const T element = (*self.impl_)[i];
      result.impl_->push_back(detail::visitElement(callback, element, i, *this));
    }
    
    return result;
  }
  
  /**
   * Creates a new array with all elements that pass the test
   * Equivalent to TypeScript: arr.filter(callback)
   */
  template<typename Fn>
  Array<T> filter(Fn&& callback) const {
    const Array self = *this;
    Array<T> result;
    
    for (std::size_t i = 0, n = self.impl_->size(); i < n && i < self.impl_->size(); ++i) {
      const T element = (*self.impl_)[i];
      if (truthy(detail::visitElement(callback, element, i, *this))) {
        result.impl_->push_back(element);
      }
    }
    
    return result;
  }
  
  /**
   * Executes a reducer function on each element, resulting in a single output value
   * Equivalent to TypeScript: arr.reduce(callback, initialValue)
   * 
   * Note: The return type is deduced from the callback's return type, not the initial value.
   * This matches TypeScript semantics where reduce(callback, 0) with a callback returning
   * number produces a number result, even though 0 could be int.
   */
  template<typename Fn, typename U>
  auto reduce(Fn&& callback, U initialValue) const 
    -> decltype(callback(std::declval<U>(), std::declval<T>())) {
    const Array self = *this;
    using ResultType = decltype(callback(std::declval<U>(), std::declval<T>()));
    ResultType accumulator = static_cast<ResultType>(std::move(initialValue));
    
    for (std::size_t i = 0, n = self.impl_->size(); i < n && i < self.impl_->size(); ++i) {
      const T element = (*self.impl_)[i];
      accumulator = callback(std::move(accumulator), element);
    }
    
    return accumulator;
  }
  
  /** xs.reduce(f): as with a first value, which is the first element */
  template<typename Fn>
  T reduce(Fn&& callback) const {
    const Array self = *this;
    if (self.impl_->empty()) detail::throwEmptyReduce();
    T accumulator = (*self.impl_)[0];
    for (std::size_t i = 1, n = self.impl_->size(); i < n && i < self.impl_->size(); ++i) {
      const T element = (*self.impl_)[i];
      accumulator = callback(std::move(accumulator), element);
    }
    return accumulator;
  }

  /**
   * Tests whether all elements in the array pass the test
   * Equivalent to TypeScript: arr.every(callback)
   */
  template<typename Fn>
  bool every(Fn&& callback) const {
    const Array self = *this;
    for (std::size_t i = 0, n = self.impl_->size(); i < n && i < self.impl_->size(); ++i) {
      const T element = (*self.impl_)[i];
      if (!truthy(detail::visitElement(callback, element, i, *this))) return false;
    }
    return true;
  }
  
  /**
   * Tests whether at least one element in the array passes the test
   * Equivalent to TypeScript: arr.some(callback)
   */
  template<typename Fn>
  bool some(Fn&& callback) const {
    const Array self = *this;
    for (std::size_t i = 0, n = self.impl_->size(); i < n && i < self.impl_->size(); ++i) {
      const T element = (*self.impl_)[i];
      if (truthy(detail::visitElement(callback, element, i, *this))) return true;
    }
    return false;
  }
  
  /**
   * Returns the first element that satisfies the testing function, or nothing: a null reference
   * where the elements are references, and an empty optional otherwise
   * Equivalent to TypeScript: arr.find(callback)
   */
  template<typename Fn, typename Found = Maybe<T>>
  Found find(Fn&& callback) const {
    const Array self = *this;
    for (std::size_t i = 0, n = self.impl_->size(); i < n && i < self.impl_->size(); ++i) {
      const T element = (*self.impl_)[i];
      if (truthy(detail::visitElement(callback, element, i, *this))) return Found(element);
    }
    return Found();
  }
  
  /**
   * Returns the index of the first element that satisfies the testing function
   * Equivalent to TypeScript: arr.findIndex(callback)
   * Returns -1 if not found
   */
  template<typename Fn>
  int findIndex(Fn&& callback) const {
    const Array self = *this;
    for (std::size_t i = 0, n = self.impl_->size(); i < n && i < self.impl_->size(); ++i) {
      const T element = (*self.impl_)[i];
      if (truthy(detail::visitElement(callback, element, i, *this))) return static_cast<int>(i);
    }
    return -1;
  }
  
  /**
   * Returns the first index at which a given element can be found
   * Equivalent to TypeScript: arr.indexOf(searchElement)
   * Returns -1 if not found
   */
  int indexOf(const T& searchElement) const {
    auto it = std::find(impl_->begin(), impl_->end(), searchElement);
    if (it != impl_->end()) {
      return static_cast<int>(std::distance(impl_->begin(), it));
    }
    return -1;
  }
  
  /**
   * Returns the last index at which a given element can be found
   * Equivalent to TypeScript: arr.lastIndexOf(searchElement)
   * Returns -1 if not found
   */
  int lastIndexOf(const T& searchElement) const {
    auto it = std::find(impl_->rbegin(), impl_->rend(), searchElement);
    if (it != impl_->rend()) {
      return static_cast<int>(std::distance(impl_->begin(), it.base()) - 1);
    }
    return -1;
  }
  
  /**
   * Determines whether an array includes a certain element
   * Equivalent to TypeScript: arr.includes(searchElement)
   */
  bool includes(const T& searchElement) const {
    return std::find(impl_->begin(), impl_->end(), searchElement) != impl_->end();
  }
  
  /**
   * Concatenates arrays and returns a new array
   * Equivalent to TypeScript: arr.concat(other)
   */
  template <typename First, typename Second, typename... Rest>
  Array<T> concat(const First& first, const Second& second, const Rest&... rest) const {
    return concat(first).concat(second, rest...);
  }
  Array<T> concat() const { return slice(); }

  /** A value that is no array, and can't hold one, is added as it is */
  template <typename E>
    requires (!detail::mayBeArray<E> && std::is_constructible_v<T, const E&>)
  Array<T> concat(const E& element) const {
    Array<T> result = slice();
    result.push(T(element));
    return result;
  }

  Array<T> concat(const Array<T>& other) const {
    Array<T> result;
    result.impl_->reserve(impl_->size() + other.impl_->size());
    // Copy elements from this array
    for (const auto& elem : *impl_) {
      result.impl_->push_back(elem);
    }
    // Copy elements from other array
    for (const auto& elem : *other.impl_) {
      result.impl_->push_back(elem);
    }
    return result;
  }
  
  /**
   * Joins all elements of an array into a string
   * Equivalent to TypeScript: arr.join(separator)
   */
  String join(const String& separator = String(",")) const {
    String result;
    const Array self = *this;
    for (std::size_t i = 0; i < self.impl_->size(); ++i) {
      if (i > 0) result += separator;
      String::appendElement(result, (*self.impl_)[i]);
    }
    return result;
  }
  
  /**
   * Reverses the array in place
   * Equivalent to TypeScript: arr.reverse()
   */
  Array<T> reverse() const {
    std::reverse(impl_->begin(), impl_->end());
    return *this;
  }
  
  /**
   * Sorts the elements of an array in place
   * Equivalent to TypeScript: arr.sort()
   */
  Array<T> sort() const {
    std::sort(impl_->begin(), impl_->end());
    return *this;
  }
  
  /**
   * Sorts the elements of an array in place using a comparison function
   * Equivalent to TypeScript: arr.sort(compareFn)
   * 
   * Note: TypeScript comparators return a number (negative/zero/positive),
   * but C++ std::sort expects a boolean comparator. We wrap the user's
   * comparator to convert the numeric result to boolean.
   */
  template<typename Fn>
  Array<T> sort(Fn&& compareFn) const {
    const Array self = *this;
    // The comparator may change the array, so sort a copy and put it back.
    // As in TypeScript, elements added meanwhile stay
    detail::Vec<T> sorted = *self.impl_;
    std::sort(sorted.begin(), sorted.end(), [&](const T& a, const T& b) {
      auto result = compareFn(a, b);
      return result < 0;
    });
    self.impl_->resize(std::max(self.impl_->size(), sorted.size()));
    std::move(sorted.begin(), sorted.end(), self.impl_->begin());
    return self;
  }
  
  /**
   * Calls a function for each element in the array
   * Equivalent to TypeScript: arr.forEach(callback)
   */
  template<typename Fn>
  void forEach(Fn&& callback) const {
    const Array self = *this;
    for (std::size_t i = 0, n = self.impl_->size(); i < n && i < self.impl_->size(); ++i) {
      const T element = (*self.impl_)[i];
      detail::visitElement(callback, element, i, *this);
    }
  }
  
  /** xs.reduceRight(f, initial): as reduce, from the last element */
  template<typename Fn, typename U>
  auto reduceRight(Fn&& callback, U initialValue) const
    -> decltype(callback(std::declval<U>(), std::declval<T>())) {
    using ResultType = decltype(callback(std::declval<U>(), std::declval<T>()));
    const Array self = *this;
    ResultType accumulator = static_cast<ResultType>(std::move(initialValue));
    for (std::size_t i = self.impl_->size(); i > 0; --i) {
      if (i > self.impl_->size()) continue;
      const T element = (*self.impl_)[i - 1];
      accumulator = callback(std::move(accumulator), element);
    }
    return accumulator;
  }

  template<typename Fn>
  T reduceRight(Fn&& callback) const {
    const Array self = *this;
    if (self.impl_->empty()) detail::throwEmptyReduce();
    T accumulator = (*self.impl_)[self.impl_->size() - 1];
    for (std::size_t i = self.impl_->size() - 1; i > 0; --i) {
      if (i > self.impl_->size()) continue;
      const T element = (*self.impl_)[i - 1];
      accumulator = callback(std::move(accumulator), element);
    }
    return accumulator;
  }

  template<typename Fn>
  int findLastIndex(Fn&& callback) const {
    const Array self = *this;
    for (std::size_t i = self.impl_->size(); i > 0; --i) {
      if (i > self.impl_->size()) continue;
      const T element = (*self.impl_)[i - 1];
      if (truthy(detail::visitElement(callback, element, i - 1, *this))) return static_cast<int>(i - 1);
    }
    return -1;
  }

  template<typename Fn, typename Found = Maybe<T>>
  Found findLast(Fn&& callback) const {
    int at = findLastIndex(callback);
    return at < 0 ? Found() : Found((*impl_)[static_cast<size_t>(at)]);
  }

  // The copying forms of reverse, sort and writing one element

  Array<T> toReversed() const { return slice().reverse(); }
  /** xs.entries(), keys() and values(), each as the array of what a loop would be given */
  Array<std::tuple<double, T>> entries() const {
    Array<std::tuple<double, T>> list;
    for (int i = 0; i < static_cast<int>(length()); i++) list.push({static_cast<double>(i), get_or_default(i)});
    return list;
  }
  Array<double> keys() const {
    Array<double> list;
    for (int i = 0; i < static_cast<int>(length()); i++) list.push(i);
    return list;
  }
  Array<T> values() const { return slice(); }
  Array<T> toSorted() const { return slice().sort(); }
  template<typename Fn>
  Array<T> toSorted(Fn&& compareFn) const { return slice().sort(std::forward<Fn>(compareFn)); }

  Array<T> with(int index, const T& value) const {
    int n = static_cast<int>(impl_->size());
    int at = index < 0 ? n + index : index;
    if (at < 0 || at >= n) throw std::out_of_range("Invalid typed array index");
    Array<T> result = slice();
    (*result.impl_)[static_cast<size_t>(at)] = value;
    return result;
  }

  /**
   * Flattens the array one level deep
   * Equivalent to TypeScript: arr.flat()
   */
  template<typename U = T>
  auto flat() const -> Array<typename U::value_type> {
    Array<typename U::value_type> result;
    
    for (const auto& element : *impl_) {
      for (const auto& inner : element) {
        result.push(inner);
      }
    }
    
    return result;
  }
  
  /** xs.flatMap(f): what f gives for each element, one level flattened */
  template<typename Fn>
  auto flatMap(Fn&& callback) const {
    using Inner = decltype(detail::visitElement(callback, std::declval<const T&>(), 0, *this));
    Array<typename Inner::value_type> result;
    std::size_t index = 0;
    for (const auto& element : *impl_) {
      auto inner = detail::visitElement(callback, element, index++, *this);
      for (int i = 0; i < static_cast<int>(inner.length()); i++) result.push(inner.get_or_default(i));
    }
    return result;
  }

  /** xs.at(i): the element at i, counting from the end when i is negative */
  T at(int index) const {
    int n = static_cast<int>(length());
    return get_or_default(index < 0 ? n + index : index);
  }

  /** at() for a destination that can hold "nothing" */
  template<typename Found = Maybe<T>>
  Found try_at(int index) const {
    int n = static_cast<int>(length());
    int i = index < 0 ? n + index : index;
    return i >= 0 && i < n ? Found(get_or_default(i)) : Found();
  }

  // Array subscript operators return pointers (nullable)
  // Returns nullptr for out-of-bounds access (JavaScript undefined semantics)
  // In GoodScript, null and undefined are synonyms

  // Non-const: an index past the end grows the array to reach it
  T* operator[](int index) {
    if (index < 0) return nullptr;
    if (index >= static_cast<int>(impl_->size())) impl_->resize(index + 1);
    return &(*impl_)[index];
  }

  const T* operator[](int index) const {
    if (index < 0 || index >= static_cast<int>(impl_->size())) return nullptr;
    return &(*impl_)[index];
  }

  T* operator[](size_t index) {
    if (index >= impl_->size()) impl_->resize(index + 1);
    return &(*impl_)[index];
  }

  const T* operator[](size_t index) const {
    if (index >= impl_->size()) return nullptr;
    return &(*impl_)[index];
  }

  /**
   * Safe element access with default value (JavaScript semantics)
   * Returns default value for out-of-bounds or negative indices
   * Equivalent to JavaScript: arr[index] || defaultValue
   */
  // Two overloads: a default argument would build a T{} on every call
  T get_or_default(int index) const {
    if (index < 0 || index >= static_cast<int>(impl_->size())) {
      return T{};
    }
    return (*impl_)[static_cast<size_t>(index)];
  }
  
  /**
   * The same element where it is, for a reader that is done with it before anything can
   * change the array
   */
  const T& borrow(int index) const {
    if (index < 0 || index >= static_cast<int>(impl_->size())) [[unlikely]] {
      static const T none{};
      return none;
    }
    return (*impl_)[static_cast<size_t>(index)];
  }

  T get_or_default(int index, const T& defaultValue) const {
    if (index < 0 || index >= static_cast<int>(impl_->size())) {
      return defaultValue;
    }
    return (*impl_)[static_cast<size_t>(index)];
  }
  
  /**
   * Direct element access by reference (bounds-checked)
   * For performance-critical code where bounds are known to be valid
   * Not part of JavaScript API - C++ optimization
   */
  T& at_ref(int index) {
    return (*impl_)[static_cast<size_t>(index)];
  }
  
  const T& at_ref(int index) const {
    return (*impl_)[static_cast<size_t>(index)];
  }
  
  /**
   * Direct element assignment without bounds checking or resize
   * For performance-critical code where bounds are known to be valid
   * Not part of JavaScript API - C++ optimization
   */
  void set_unchecked(int index, const T& value) const {
    (*impl_)[static_cast<size_t>(index)] = value;
  }
  
  void set_unchecked(int index, T&& value) const {
    (*impl_)[static_cast<size_t>(index)] = std::move(value);
  }
  
  /**
   * arr[index] = value, growing the array to reach the index.
   * Returns the element, as the value of the assignment.
   */
  const T& set(int index, T value) const {
    if (index < 0) {
      throw std::out_of_range("Array index must not be negative");
    }
    size_t idx = static_cast<size_t>(index);
    if (idx >= impl_->size()) {
      impl_->resize(idx + 1);
    }
    return (*impl_)[idx] = std::move(value);
  }
  
  // STL-compatible iterators
  
  iterator begin() { return impl_->begin(); }
  iterator end() { return impl_->end(); }
  const_iterator begin() const { return impl_->begin(); }
  const_iterator end() const { return impl_->end(); }
  const_iterator cbegin() const { return impl_->cbegin(); }
  const_iterator cend() const { return impl_->cend(); }
  
  // As in TypeScript, === asks whether two values are the same array
  
  bool operator==(const Array<T>& other) const {
    return impl_ == other.impl_;
  }
  
  bool operator!=(const Array<T>& other) const {
    return impl_ != other.impl_;
  }
};

/** `[...x]` of a set or a generator: read to the end into an array */
template<typename T, typename C>
  requires (!std::is_same_v<std::remove_cvref_t<C>, String>)
Array<T> toArray(C&& source) {
  Array<T> out;
  for (auto&& item : iterate(std::forward<C>(source))) out.push(T(item));
  return out;
}

/** A string given as an ArrayLike: one string for each UTF-16 unit, as `text[i]` reads it */
inline Array<String> units(const String& text) {
  Array<String> out;
  for (int i = 0; i < text.length(); ++i) out.push(text.charAt(i));
  return out;
}

/** `[...text]`: one string for each code point, a surrogate pair staying together */
template<typename T>
Array<T> toArray(const String& text) {
  Array<T> out;
  int n = text.length();
  for (int i = 0; i < n; ++i) {
    int unit = text.charCodeAt(i);
    if (unit >= 0xD800 && unit < 0xDC00 && i + 1 < n) {
      int next = text.charCodeAt(i + 1);
      if (next >= 0xDC00 && next < 0xE000) {
        out.push(text.substring(i, i + 2));
        ++i;
        continue;
      }
    }
    out.push(text.charAt(i));
  }
  return out;
}


namespace detail {
/** The values String.raw is given: one, or an array that was spread into it */
inline void addRawValue(std::vector<String>& values, const String& value) { values.push_back(value); }
template<typename T>
void addRawValue(std::vector<String>& values, const Array<T>& spread) {
  for (int i = 0; i < spread.length(); ++i) values.push_back(String::from(spread.get_or_default(i)));
}
template<typename... Ts>
void addRawValue(std::vector<String>& values, const std::tuple<Ts...>& spread) {
  std::apply([&values](const auto&... value) { (values.push_back(String::from(value)), ...); }, spread);
}
}  // namespace detail

/** Makes room before a loop that adds as many as n. One that may end early may never come to that: n can be 1e12 */
template<typename T>
void expectUpTo(const Array<T>& array, double n, bool mayEnd = false) {
  if (n > 0) array.reserve(static_cast<size_t>(std::min(n, mayEnd ? 4096.0 : 16777216.0)));
}

/** String.raw(strings, ...values): a value between each two pieces; one with no place is left out */
template<typename... Parts>
String rawText(const Array<String>& raw, const Parts&... parts) {
  std::vector<String> values;
  (detail::addRawValue(values, parts), ...);
  String text("");
  for (int i = 0; i < raw.length(); ++i) {
    text = text + raw.get_or_default(i);
    if (i + 1 < raw.length() && i < static_cast<int>(values.size())) text = text + values[static_cast<size_t>(i)];
  }
  return text;
}

} // namespace gs
