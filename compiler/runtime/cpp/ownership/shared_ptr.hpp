#pragma once

/**
 * gs::shared_ptr: std::shared_ptr with a count that is not atomic.
 *
 * What a program makes (objects, captured variables, arrays, maps and sets) is only ever
 * touched on the thread of the event loop, so counting its references needs no atomic
 * instruction. What another thread does share, the state of a promise that thread settles, is
 * held by std::shared_ptr: nothing held by this one may be copied or dropped on a thread other
 * than the program's.
 *
 * It has the parts of std::shared_ptr that the runtime and the generated code use, with the
 * same meaning. An object and its counts are one block, from the pool.
 */

#include <compare>
#include <cstddef>
#include <functional>
#include <memory>
#include <type_traits>
#include <utility>
#include <vector>
#include "pool.hpp"

namespace gs {

template <typename T> class shared_ptr;
template <typename T> class enable_shared_from_this;

namespace detail {

/** The counts of an object, which come before it in its block */
class Counts {
  friend class Ending;
  std::size_t strong_ = 1;
  std::size_t weak_ = 1;  // the strong references have one between them

  virtual void end() noexcept = 0;   // the object is no longer referred to
  virtual void free() noexcept = 0;  // nor is its block

protected:
  ~Counts() = default;

public:
  std::size_t strong() const { return strong_; }
  void hold() { ++strong_; }
  void drop() noexcept {
    if (--strong_ == 0) end();
  }
  void holdWeak() { ++weak_; }
  bool lastWeak() noexcept { return --weak_ == 0; }
  void dropWeak() noexcept {
    if (lastWeak()) free();
  }
};

/**
 * An object that ends lets go of what it holds, which may end in turn: a long list would need
 * as much stack as it has nodes. Past a depth, objects wait here for those above to be done.
 */
class Ending {
  static constexpr int kDeep = 200;
  static inline int depth_ = 0;
  static inline bool any_ = false;
  // (never destroyed, as objects may still end after it when the program does)
  static std::vector<Counts*>& waiting() { static auto* list = new std::vector<Counts*>; return *list; }

  [[gnu::noinline, gnu::cold]] static void wait(Counts* object) {
    waiting().push_back(object);
    any_ = true;
  }
  [[gnu::noinline, gnu::cold]] static void endWaiting() {
    depth_ = 1;  // (what comes to wait meanwhile is taken up here, not further in)
    for (auto& list = waiting(); !list.empty();) {
      Counts* object = list.back();
      list.pop_back();
      object->end();
    }
    depth_ = 0;
    any_ = false;
  }

public:
  /** End an object with `now`, or leave it to wait as one that is gone */
  template <typename F>
  static void end(Counts* object, F now) {
    const int depth = depth_;
    if (depth >= kDeep) [[unlikely]] return wait(object);
    depth_ = depth + 1;
    now();
    depth_ = depth;
    if (depth == 0 && any_) [[unlikely]] endWaiting();
  }
};

template <typename T>
class Block final : public Counts {
  union { T value_; };

  // (one virtual call for an object without weak references, as most are)
  void end() noexcept override {
    if constexpr (std::is_trivially_destructible_v<T>) {
      if (lastWeak()) Block::free();
      return;
    }
    Ending::end(this, [this] {
      value_.~T();
      if (lastWeak()) Block::free();
    });
  }
  void free() noexcept override {
    this->~Block();
    PoolAllocator<Block>().deallocate(this, 1);
  }
  ~Block() {}

public:
  template <typename... Args>
  explicit Block(Args&&... args) : value_(std::forward<Args>(args)...) {}

  T* value() { return std::addressof(value_); }

  template <typename... Args>
  static Block* make(Args&&... args) {
    PoolAllocator<Block> memory;
    Block* block = memory.allocate(1);
    try {
      return ::new (static_cast<void*>(block)) Block(std::forward<Args>(args)...);
    } catch (...) {
      memory.deallocate(block, 1);
      throw;
    }
  }
};

/** A reference that does not keep the object, and knows whether it is still there */
template <typename T>
class WeakRef {
  T* object_ = nullptr;
  Counts* counts_ = nullptr;

public:
  WeakRef() = default;
  template <typename U> requires std::is_convertible_v<U*, T*>
  WeakRef(const shared_ptr<U>& target) : WeakRef(target.object_, target.counts_) {}
  WeakRef(T* object, Counts* counts) : object_(object), counts_(counts) { if (counts_) counts_->holdWeak(); }
  WeakRef(const WeakRef& other) : WeakRef(other.object_, other.counts_) {}
  WeakRef(WeakRef&& other) noexcept
    : object_(std::exchange(other.object_, nullptr)), counts_(std::exchange(other.counts_, nullptr)) {}
  WeakRef& operator=(WeakRef other) noexcept {
    std::swap(object_, other.object_);
    std::swap(counts_, other.counts_);
    return *this;
  }
  ~WeakRef() { if (counts_) counts_->dropWeak(); }

  bool expired() const { return !counts_ || counts_->strong() == 0; }
  shared_ptr<T> lock() const { return expired() ? shared_ptr<T>() : shared_ptr<T>(object_, counts_); }
};

}  // namespace detail

template <typename T>
class shared_ptr {
  T* object_ = nullptr;
  detail::Counts* counts_ = nullptr;

  template <typename U> friend class shared_ptr;
  template <typename U> friend class detail::WeakRef;
  template <typename U, typename... Args> friend shared_ptr<U> make_shared(Args&&... args);

  struct Adopt {};
  shared_ptr(T* object, detail::Counts* counts, Adopt) : object_(object), counts_(counts) {}
  shared_ptr(T* object, detail::Counts* counts) : object_(object), counts_(counts) { if (counts_) counts_->hold(); }

public:
  using element_type = T;

  shared_ptr() = default;
  shared_ptr(std::nullptr_t) {}

  shared_ptr(const shared_ptr& other) : shared_ptr(other.object_, other.counts_) {}
  shared_ptr(shared_ptr&& other) noexcept
    : object_(std::exchange(other.object_, nullptr)), counts_(std::exchange(other.counts_, nullptr)) {}

  template <typename U> requires std::is_convertible_v<U*, T*>
  shared_ptr(const shared_ptr<U>& other) : shared_ptr(other.object_, other.counts_) {}
  template <typename U> requires std::is_convertible_v<U*, T*>
  shared_ptr(shared_ptr<U>&& other) noexcept
    : object_(std::exchange(other.object_, nullptr)), counts_(std::exchange(other.counts_, nullptr)) {}

  /** To `object`, which lives as long as what `owner` refers to */
  template <typename U>
  shared_ptr(const shared_ptr<U>& owner, T* object) : shared_ptr(object, owner.counts_) {}

  // (what was held is dropped last, when this already refers to the other: dropping it may
  // run a destructor that comes back here, or end the very object that `other` is a field of)
  shared_ptr& operator=(const shared_ptr& other) {
    shared_ptr(other).swap(*this);
    return *this;
  }
  shared_ptr& operator=(shared_ptr&& other) noexcept {
    shared_ptr(std::move(other)).swap(*this);
    return *this;
  }

  ~shared_ptr() { if (counts_) counts_->drop(); }

  void swap(shared_ptr& other) noexcept {
    std::swap(object_, other.object_);
    std::swap(counts_, other.counts_);
  }
  void reset() noexcept { shared_ptr().swap(*this); }

  T* get() const { return object_; }
  T* operator->() const { return object_; }
  std::add_lvalue_reference_t<T> operator*() const { return *object_; }
  explicit operator bool() const { return object_ != nullptr; }
  long use_count() const { return counts_ ? static_cast<long>(counts_->strong()) : 0; }
};

template <typename T, typename U>
bool operator==(const shared_ptr<T>& a, const shared_ptr<U>& b) { return a.get() == b.get(); }
template <typename T>
bool operator==(const shared_ptr<T>& a, std::nullptr_t) { return !a; }
template <typename T, typename U>
std::strong_ordering operator<=>(const shared_ptr<T>& a, const shared_ptr<U>& b) {
  return std::compare_three_way()(a.get(), b.get());
}

template <typename T, typename U>
shared_ptr<T> static_pointer_cast(const shared_ptr<U>& from) {
  return shared_ptr<T>(from, static_cast<T*>(from.get()));
}

template <typename T, typename U>
shared_ptr<T> dynamic_pointer_cast(const shared_ptr<U>& from) {
  if (auto* object = dynamic_cast<T*>(from.get())) return shared_ptr<T>(from, object);
  return nullptr;
}

/** For a class whose methods hand out `this` */
template <typename T>
class enable_shared_from_this {
  mutable detail::WeakRef<T> self_;

  template <typename U, typename... Args> friend shared_ptr<U> make_shared(Args&&... args);

protected:
  enable_shared_from_this() = default;
  // (a copy is an object of its own)
  enable_shared_from_this(const enable_shared_from_this&) {}
  enable_shared_from_this& operator=(const enable_shared_from_this&) { return *this; }
  ~enable_shared_from_this() = default;

public:
  shared_ptr<T> shared_from_this() const {
    auto self = self_.lock();
    if (!self) throw std::bad_weak_ptr();
    return self;
  }
  detail::WeakRef<T> weak_from_this() const { return self_; }
};

template <typename T, typename... Args>
shared_ptr<T> make_shared(Args&&... args) {
  auto* block = detail::Block<T>::make(std::forward<Args>(args)...);
  shared_ptr<T> made(block->value(), block, typename shared_ptr<T>::Adopt{});
  auto remember = [&]<typename Root>(const enable_shared_from_this<Root>* object) {
    object->self_ = detail::WeakRef<Root>(made);
  };
  if constexpr (requires { remember(made.get()); }) remember(made.get());
  return made;
}

}  // namespace gs

template <typename T>
struct std::hash<gs::shared_ptr<T>> {
  std::size_t operator()(const gs::shared_ptr<T>& value) const { return std::hash<T*>()(value.get()); }
};
