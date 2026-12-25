#pragma once

#include "collector.hpp"
#include "string.hpp"

// The memory behind a gs::Array in the GC runtime: the collector's heap, which frees
// what nothing refers to any more, so releasing is nothing to do
namespace gs::detail {

struct ArrayMemory {
  template <typename T>
  static T* allocate(size_t count) {
    // numbers hold no references, so the collector need not look through them
    if constexpr (std::is_arithmetic_v<T>) return static_cast<T*>(gc::allocateAtomic(sizeof(T) * count));
    else return new T[count]();
  }

  template <typename T>
  static void release(T*) {}

  template <typename V>
  class Handle {
    V* object_ = new V();

  public:
    Handle() = default;
    explicit Handle(std::nullptr_t) : object_(nullptr) {}  // holds nothing, allocates nothing
    explicit operator bool() const { return object_ != nullptr; }
    V* operator->() const { return object_; }
    V& operator*() const { return *object_; }
    bool operator==(const Handle& other) const { return object_ == other.object_; }
    bool operator!=(const Handle& other) const { return object_ != other.object_; }
  };
};

}  // namespace gs::detail

#include "../shared/array.hpp"
