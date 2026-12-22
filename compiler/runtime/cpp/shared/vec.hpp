#pragma once

/**
 * gs::detail::Vec<T>: the growable storage of a gs::Array, for both memory modes.
 *
 * Like std::vector, but the memory comes from `ArrayMemory`, which each runtime
 * defines before including this file: `allocate<T>(n)` gives n default-constructed
 * elements and `release(p)` gives them back (the collector does that itself in GC
 * mode, where no destructor ever runs). A std::vector would put its buffer on the
 * C++ heap, which the collector cannot see into, and it has a bit-packed
 * vector<bool>; this does not.
 *
 * Elements past the size are kept default-constructed, so what was removed does not
 * keep anything alive.
 */

#include <algorithm>
#include <cstddef>
#include <iterator>
#include <type_traits>
#include <utility>

namespace gs::detail {

template <typename T>
class Vec {
  T* data_ = nullptr;
  size_t size_ = 0;
  size_t capacity_ = 0;

  /** Room for at least `wanted` elements, keeping what is there */
  void grow(size_t wanted) {
    if (wanted <= capacity_) return;
    size_t capacity = std::max<size_t>({ wanted, capacity_ + capacity_ / 2, 8 });
    T* block = ArrayMemory::template allocate<T>(capacity);
    for (size_t i = 0; i < size_; ++i) block[i] = std::move(data_[i]);
    ArrayMemory::release(data_);
    data_ = block;
    capacity_ = capacity;
  }

  /** Forget the elements from `from` on */
  void clearFrom(size_t from) {
    for (size_t i = from; i < size_; ++i) data_[i] = T{};
  }

public:
  using value_type = T;
  using iterator = T*;
  using const_iterator = const T*;

  Vec() = default;

  Vec(const Vec& other) {
    reserve(other.size_);
    for (size_t i = 0; i < other.size_; ++i) data_[i] = other.data_[i];
    size_ = other.size_;
  }

  Vec(Vec&& other) noexcept : data_(other.data_), size_(other.size_), capacity_(other.capacity_) {
    other.data_ = nullptr;
    other.size_ = other.capacity_ = 0;
  }

  Vec& operator=(const Vec& other) {
    if (this != &other) {
      Vec copy(other);
      *this = std::move(copy);
    }
    return *this;
  }

  Vec& operator=(Vec&& other) noexcept {
    if (this != &other) {
      ArrayMemory::release(data_);
      data_ = other.data_;
      size_ = other.size_;
      capacity_ = other.capacity_;
      other.data_ = nullptr;
      other.size_ = other.capacity_ = 0;
    }
    return *this;
  }

  ~Vec() { ArrayMemory::release(data_); }

  size_t size() const { return size_; }
  bool empty() const { return size_ == 0; }
  size_t capacity() const { return capacity_; }
  T* data() { return data_; }
  const T* data() const { return data_; }

  T& operator[](size_t index) { return data_[index]; }
  const T& operator[](size_t index) const { return data_[index]; }
  T& front() { return data_[0]; }
  T& back() { return data_[size_ - 1]; }

  iterator begin() { return data_; }
  iterator end() { return data_ + size_; }
  const_iterator begin() const { return data_; }
  const_iterator end() const { return data_ + size_; }
  const_iterator cbegin() const { return data_; }
  const_iterator cend() const { return data_ + size_; }
  std::reverse_iterator<iterator> rbegin() { return std::reverse_iterator<iterator>(end()); }
  std::reverse_iterator<iterator> rend() { return std::reverse_iterator<iterator>(begin()); }
  std::reverse_iterator<const_iterator> rbegin() const { return std::reverse_iterator<const_iterator>(end()); }
  std::reverse_iterator<const_iterator> rend() const { return std::reverse_iterator<const_iterator>(begin()); }

  void reserve(size_t wanted) { grow(wanted); }

  void push_back(const T& value) {
    if (size_ == capacity_) {
      // value may be one of our own elements, which growing moves from
      T copy = value;
      grow(size_ + 1);
      data_[size_++] = std::move(copy);
    } else {
      data_[size_++] = value;
    }
  }

  void push_back(T&& value) {
    if (size_ == capacity_) {
      T copy = std::move(value);
      grow(size_ + 1);
      data_[size_++] = std::move(copy);
    } else {
      data_[size_++] = std::move(value);
    }
  }

  void pop_back() {
    data_[--size_] = T{};
  }

  void clear() {
    clearFrom(0);
    size_ = 0;
  }

  void resize(size_t count) {
    if (count < size_) {
      clearFrom(count);
    } else {
      grow(count);
    }
    size_ = count;
  }

  void resize(size_t count, const T& value) {
    size_t from = size_;
    resize(count);
    for (size_t i = from; i < count; ++i) data_[i] = value;
  }

  /** Open a gap of `count` elements at `at` and return where it starts */
  size_t open(size_t at, size_t count) {
    grow(size_ + count);
    for (size_t i = size_; i > at; --i) data_[i - 1 + count] = std::move(data_[i - 1]);
    size_ += count;
    return at;
  }

  iterator insert(const_iterator position, const T& value) {
    T copy = value;
    size_t at = open(position - data_, 1);
    data_[at] = std::move(copy);
    return data_ + at;
  }

  iterator insert(const_iterator position, T&& value) {
    T copy = std::move(value);
    size_t at = open(position - data_, 1);
    data_[at] = std::move(copy);
    return data_ + at;
  }

  template <typename It>
  iterator insert(const_iterator position, It first, It last) {
    size_t before = position - data_;
    size_t count = static_cast<size_t>(std::distance(first, last));
    // the source may be this vector, which opening the gap moves around
    Vec copy;
    copy.reserve(count);
    for (; first != last; ++first) copy.push_back(*first);
    size_t at = open(before, count);
    for (size_t i = 0; i < count; ++i) data_[at + i] = std::move(copy.data_[i]);
    return data_ + at;
  }

  iterator erase(const_iterator position) { return erase(position, position + 1); }

  iterator erase(const_iterator first, const_iterator last) {
    size_t from = first - data_;
    size_t count = last - first;
    if (count == 0) return data_ + from;
    for (size_t i = from; i + count < size_; ++i) data_[i] = std::move(data_[i + count]);
    size_t newSize = size_ - count;
    for (size_t i = newSize; i < size_; ++i) data_[i] = T{};
    size_ = newSize;
    return data_ + from;
  }
};

}  // namespace gs::detail
