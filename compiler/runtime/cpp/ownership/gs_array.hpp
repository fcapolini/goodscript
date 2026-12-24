#pragma once

#include <memory>
#include <string>
#include "gs_string.hpp"

// The memory behind a gs::Array in the ownership runtime: ordinary C++ memory, and
// a handle that is counted, so the last holder of an Array gives its elements back
namespace gs::detail {

struct ArrayMemory {
  template <typename T>
  static T* allocate(size_t count) { return new T[count](); }

  template <typename T>
  static void release(T* block) { delete[] block; }

  template <typename V>
  class Handle {
    std::shared_ptr<V> shared_ = std::make_shared<V>();

  public:
    Handle() = default;
    explicit Handle(std::nullptr_t) : shared_(nullptr) {}  // holds nothing, allocates nothing
    explicit operator bool() const { return shared_ != nullptr; }
    V* operator->() const { return shared_.get(); }
    V& operator*() const { return *shared_; }
    bool operator==(const Handle& other) const { return shared_ == other.shared_; }
    bool operator!=(const Handle& other) const { return shared_ != other.shared_; }
  };
};

}  // namespace gs::detail

#include "../shared/array.hpp"
