#pragma once

#include "collector.hpp"
#include <cstring>
#include <string>
#include <string_view>
#include <algorithm>

// Strings are UTF-16; see shared/string.hpp for the class itself
namespace gs::detail {

/**
 * Where the text of a gs::String lives in the GC runtime.
 *
 * A short text (up to 11 units) is kept inside the object, a longer one on the
 * collector's heap: nothing here is ever freed by a destructor, as the collector
 * does not run them. Layout: 24 bytes of text or a pointer, the length and the
 * capacity (0 while the text is inside).
 */
class StringBuffer {
  static constexpr size_t kInline = 11;

  union {
    char16_t* heap_;
    char16_t inline_[kInline + 1];
  };
  size_t size_;
  size_t capacity_;  // of the heap block, in units including the NUL; 0 when inline

  bool onHeap() const { return capacity_ != 0; }
  char16_t* mutableData() { return onHeap() ? heap_ : inline_; }

  /** Room for `units` units and a NUL, keeping what is there */
  void grow(size_t units) {
    if (units <= kInline || (onHeap() && units < capacity_)) return;
    size_t capacity = std::max(units + 1, onHeap() ? capacity_ * 2 : units + 1);
    char16_t* block = static_cast<char16_t*>(gc::allocateAtomic(capacity * sizeof(char16_t)));
    std::memcpy(block, data(), (size_ + 1) * sizeof(char16_t));
    heap_ = block;
    capacity_ = capacity;
  }

public:
  StringBuffer() : size_(0), capacity_(0) { inline_[0] = 0; }

  explicit StringBuffer(std::u16string_view view) : size_(view.size()), capacity_(0) {
    if (size_ <= kInline) {
      std::memcpy(inline_, view.data(), size_ * sizeof(char16_t));
      inline_[size_] = 0;
    } else {
      capacity_ = size_ + 1;
      heap_ = static_cast<char16_t*>(gc::allocateAtomic(capacity_ * sizeof(char16_t)));
      std::memcpy(heap_, view.data(), size_ * sizeof(char16_t));
      heap_[size_] = 0;
    }
  }

  StringBuffer(const StringBuffer& other) : StringBuffer(other.view()) {}

  StringBuffer(StringBuffer&& other) noexcept : size_(other.size_), capacity_(other.capacity_) {
    if (other.onHeap()) {
      heap_ = other.heap_;
      other.size_ = 0;
      other.capacity_ = 0;
      other.inline_[0] = 0;
    } else {
      std::memcpy(inline_, other.inline_, (size_ + 1) * sizeof(char16_t));
    }
  }

  StringBuffer& operator=(const StringBuffer& other) {
    if (this != &other) *this = StringBuffer(other.view());
    return *this;
  }

  StringBuffer& operator=(StringBuffer&& other) noexcept {
    if (this != &other) {
      size_ = other.size_;
      capacity_ = other.capacity_;
      if (other.onHeap()) {
        heap_ = other.heap_;
        other.size_ = 0;
        other.capacity_ = 0;
        other.inline_[0] = 0;
      } else {
        std::memcpy(inline_, other.inline_, (size_ + 1) * sizeof(char16_t));
      }
    }
    return *this;
  }

  const char16_t* data() const { return onHeap() ? heap_ : inline_; }
  size_t size() const { return size_; }
  std::u16string_view view() const { return std::u16string_view(data(), size_); }

  void reserve(size_t capacity) { grow(capacity); }

  void append(std::u16string_view view) {
    // (view may be a part of this very text, which grow() can move)
    std::u16string copy;
    if (view.data() >= data() && view.data() < data() + size_ + 1) {
      copy = std::u16string(view);
      view = copy;
    }
    grow(size_ + view.size());
    std::memcpy(mutableData() + size_, view.data(), view.size() * sizeof(char16_t));
    size_ += view.size();
    mutableData()[size_] = 0;
  }

  void prepend(std::u16string_view view) {
    std::u16string joined(view);
    joined += this->view();
    *this = StringBuffer(joined);
  }
};

}  // namespace gs::detail

#include "../shared/string.hpp"
