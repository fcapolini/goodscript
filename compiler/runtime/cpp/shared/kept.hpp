#pragma once

#include <optional>
#include <utility>

namespace gs {

/** What a generic function returns, kept while a finally block runs: `(value, kept)`, for a T that may be void */
template<typename T>
struct Kept {
  std::optional<T> value;

  T take() { return std::move(*value); }

  template<typename V>
  friend Kept& operator,(V&& given, Kept& kept) {
    kept.value.emplace(std::forward<V>(given));
    return kept;
  }
};

template<>
struct Kept<void> {
  void take() const noexcept {}
};

}  // namespace gs
