#pragma once

#include <string>
#include <string_view>

// Strings are UTF-16; see shared/string.hpp for the class itself
namespace gs::detail {

/** Where the text of a gs::String lives in the ownership runtime: an ordinary std::u16string */
class StringBuffer {
  std::u16string text_;

public:
  StringBuffer() = default;
  explicit StringBuffer(std::u16string_view view) : text_(view) {}

  std::u16string_view view() const { return text_; }
  const char16_t* data() const { return text_.c_str(); }
  size_t size() const { return text_.size(); }
  void append(std::u16string_view view) { text_.append(view); }
  void prepend(std::u16string_view view) { text_.insert(0, view); }
  void reserve(size_t capacity) { text_.reserve(capacity); }
};

}  // namespace gs::detail

#include "../shared/string.hpp"
