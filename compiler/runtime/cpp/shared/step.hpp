#pragma once

#include "dynamic.hpp"
#include "inspect.hpp"
#include "json.hpp"

namespace gs {

/** What next() of a generator gives. V has room for nothing, which its value is at the end */
template<typename V>
struct Step {
  V value{};
  bool done = false;

  String gs_json() const {
    std::string out = "{";
    bool first = true;
    JSON::field(out, first, "value", value, true);
    JSON::field(out, first, "done", done, false);
    out += "}";
    return String(out);
  }
  std::string gs_inspect(Inspector& in, int depth) const {
    return in.object("", depth, [&](Inspector::Entries& out) {
      in.field(out, "value", value, depth, Nothing::Undefined);
      in.field(out, "done", done, depth, Nothing::Null);
    });
  }
  void gs_members(Members& out) const {
    out.field("value", value, false);
    out.field("done", done, false);
  }
};

}  // namespace gs
