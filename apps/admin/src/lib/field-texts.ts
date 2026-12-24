export const issueText: Readonly<Record<string, string>> = {
  product_name_missing: "Thiếu tên sản phẩm.", short_description_missing: "Thiếu mô tả ngắn.",
  description_missing: "Thiếu mô tả chi tiết.", primary_category_invalid: "Danh mục chính phải hiển thị và nằm trong danh mục của sản phẩm.",
  active_variant_missing: "Cần ít nhất một biến thể hoạt động.", variant_price_missing: "Biến thể hoạt động chưa có giá.",
  variant_price_invalid: "Giá biến thể nằm ngoài khoảng cho phép.", cover_alt_missing: "Thiếu ảnh bìa có ALT hợp lệ.",
  required_attribute_missing: "Thiếu giá trị thuộc tính bắt buộc.", variant_axis_missing: "Thiếu giá trị trục biến thể.",
  variant_axis_duplicate: "Các biến thể hoạt động có tổ hợp trục trùng nhau.",
  seo_title_invalid: "Tiêu đề SEO cần có nội dung và tối đa 70 ký tự.",
  seo_description_invalid: "Mô tả SEO cần từ 50 đến 160 ký tự."
};

/** Codes the server puts in `errors[field]` instead of a sentence. */
const fieldCodeTexts: Readonly<Record<string, string>> = {
  ...issueText,
  required: "Cần nhập mục này.",
  not_found: "Không tìm thấy dữ liệu đã chọn.",
  unsupported_field: "Mục này không được phép thay đổi.",
  invalid_status: "Trạng thái không hợp lệ.",
  invalid_date: "Ngày không hợp lệ.",
  invalid_email: "Email không hợp lệ.",
  invalid_full_name: "Họ tên không hợp lệ.",
  invalid_receiver_name: "Tên người nhận không hợp lệ.",
  invalid_address_line: "Địa chỉ chi tiết không hợp lệ.",
  invalid_province_code: "Tỉnh/Thành phố không hợp lệ.",
  invalid_ward_code: "Phường/Xã không hợp lệ.",
  invalid_label: "Nhãn không hợp lệ.",
  invalid_verify_note: "Ghi chú xác minh cần từ 3 đến 500 ký tự.",
  invalid_current_password: "Mật khẩu hiện tại chưa đúng.",
  email_exists: "Email này đã được dùng.",
  ward_required: "Chọn hoặc nhập phường/xã.",
  discount_note_required: "Nhập lý do giảm giá.",
  invalid_cancel_reason: "Lý do hủy không hợp lệ.",
  tag_not_found: "Nhãn khách hàng không còn tồn tại.",
  referred_customer_not_found: "Không tìm thấy khách được giới thiệu.",
  self_referral_not_allowed: "Khách không thể tự giới thiệu chính mình.",
  self_merge_not_allowed: "Không thể gộp hồ sơ vào chính nó.",
  interest_reference_not_found: "Không tìm thấy mục khách quan tâm.",
  invalid_discount_type: "Kiểu giảm giá không hợp lệ.",
  invalid_discount_value: "Mức giảm không hợp lệ.",
  invalid_voucher_code: "Mã giảm giá không đúng định dạng.",
  invalid_max_discount_vnd: "Mức giảm tối đa không hợp lệ.",
  max_discount_only_for_percent: "Mức giảm tối đa chỉ dùng cho mã giảm theo phần trăm.",
  invalid_min_order_vnd: "Giá trị đơn tối thiểu không hợp lệ.",
  invalid_usage_limit: "Tổng số lượt dùng không hợp lệ.",
  usage_limit_below_used_count: "Tổng số lượt dùng không được thấp hơn số lượt đã dùng.",
  invalid_per_customer_limit: "Số lượt mỗi khách không hợp lệ.",
  invalid_bound_customer_id: "Khách hàng gắn với mã không hợp lệ.",
  invalid_starts_at: "Thời điểm bắt đầu không hợp lệ.",
  invalid_ends_at: "Thời điểm kết thúc không hợp lệ.",
  ends_at_must_be_after_starts_at: "Thời điểm kết thúc phải sau thời điểm bắt đầu.",
  must_be_in_future: "Thời điểm phải ở tương lai.",
  // A whole-form sentence ("các trường bên dưới") reads wrong under one field.
  validation_failed: "Thông tin ở mục này chưa hợp lệ."
};

/** Sentences pass through; a machine code or raw JSON never reaches staff. */
export function fieldText(value: string, general: Readonly<Record<string, string>> = {}) {
  if (!/^(?:[a-z][a-z0-9_]*|\{[^]*)$/.test(value)) return value;
  return fieldCodeTexts[value] ?? general[value] ?? fieldCodeTexts.validation_failed;
}
