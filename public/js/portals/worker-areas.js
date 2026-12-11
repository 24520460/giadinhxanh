// Former districts for current wards under Resolution 1685/NQ-UBTVQH15.
// https://chinhphu.vn/?docid=214007&pageid=27160
// Crosswalk: https://replus.com.vn/tra-cuu-dia-chi-sau-sap-nhap/
const hcmDistrictWards = {
  "Quận 1": ["Phường Sài Gòn", "Phường Tân Định", "Phường Bến Thành", "Phường Cầu Ông Lãnh"],
  "Quận 3": ["Phường Bàn Cờ", "Phường Xuân Hòa", "Phường Nhiêu Lộc"],
  "Quận 4": ["Phường Xóm Chiếu", "Phường Khánh Hội", "Phường Vĩnh Hội"],
  "Quận 5": ["Phường Chợ Quán", "Phường An Đông", "Phường Chợ Lớn"],
  "Quận 6": ["Phường Bình Tây", "Phường Bình Tiên", "Phường Bình Phú", "Phường Phú Lâm"],
  "Quận 7": ["Phường Tân Thuận", "Phường Phú Thuận", "Phường Tân Mỹ", "Phường Tân Hưng"],
  "Quận 8": ["Phường Bình Phú", "Phường Chánh Hưng", "Phường Phú Định", "Phường Bình Đông", "Xã Tân Nhựt", "Xã Bình Hưng"],
  "Quận 10": ["Phường Diên Hồng", "Phường Vườn Lài", "Phường Hòa Hưng"],
  "Quận 11": ["Phường Minh Phụng", "Phường Bình Thới", "Phường Hòa Bình", "Phường Phú Thọ"],
  "Quận 12": ["Phường Đông Hưng Thuận", "Phường Trung Mỹ Tây", "Phường Tân Thới Hiệp", "Phường Thới An", "Phường An Phú Đông"],
  "Quận Bình Tân": ["Phường An Lạc", "Phường Bình Tân", "Phường Tân Tạo", "Phường Bình Trị Đông", "Phường Bình Hưng Hòa", "Xã Tân Vĩnh Lộc", "Xã Tân Nhựt"],
  "Quận Bình Thạnh": ["Phường Gia Định", "Phường Bình Thạnh", "Phường Bình Lợi Trung", "Phường Thạnh Mỹ Tây", "Phường Bình Quới"],
  "Quận Gò Vấp": ["Phường Hạnh Thông", "Phường An Nhơn", "Phường Gò Vấp", "Phường An Hội Đông", "Phường Thông Tây Hội", "Phường An Hội Tây"],
  "Quận Phú Nhuận": ["Phường Đức Nhuận", "Phường Cầu Kiệu", "Phường Phú Nhuận"],
  "Quận Tân Bình": ["Phường Tân Sơn Hòa", "Phường Tân Sơn Nhất", "Phường Tân Hòa", "Phường Bảy Hiền", "Phường Tân Bình", "Phường Tân Sơn"],
  "Quận Tân Phú": ["Phường Bình Hưng Hòa", "Phường Tây Thạnh", "Phường Tân Sơn Nhì", "Phường Phú Thọ Hòa", "Phường Tân Phú", "Phường Phú Thạnh"],
  "TP. Thủ Đức": ["Phường Hiệp Bình", "Phường Thủ Đức", "Phường Tam Bình", "Phường Linh Xuân", "Phường Tăng Nhơn Phú", "Phường Long Bình", "Phường Long Phước", "Phường Long Trường", "Phường Cát Lái", "Phường Bình Trưng", "Phường Phước Long", "Phường An Khánh"],
  "Huyện Bình Chánh": ["Phường Bình Đông", "Phường Tân Tạo", "Xã Vĩnh Lộc", "Xã Tân Vĩnh Lộc", "Xã Bình Lợi", "Xã Tân Nhựt", "Xã Bình Chánh", "Xã Hưng Long", "Xã Bình Hưng"],
  "Huyện Cần Giờ": ["Xã Bình Khánh", "Xã An Thới Đông", "Xã Cần Giờ", "Xã Thạnh An"],
  "Huyện Củ Chi": ["Xã Củ Chi", "Xã Tân An Hội", "Xã Thái Mỹ", "Xã An Nhơn Tây", "Xã Nhuận Đức", "Xã Phú Hòa Đông", "Xã Bình Mỹ"],
  "Huyện Hóc Môn": ["Xã Đông Thạnh", "Xã Hóc Môn", "Xã Xuân Thới Sơn", "Xã Bà Điểm"],
  "Huyện Nhà Bè": ["Xã Nhà Bè", "Xã Hiệp Phước"],
  "TP. Thủ Dầu Một": ["Phường Thủ Dầu Một", "Phường Phú Lợi", "Phường Chánh Hiệp", "Phường Bình Dương", "Phường Phú An"],
  "TP. Dĩ An": ["Phường Đông Hòa", "Phường Dĩ An", "Phường Tân Đông Hiệp"],
  "TP. Thuận An": ["Phường An Phú", "Phường Bình Hòa", "Phường Lái Thiêu", "Phường Thuận An", "Phường Thuận Giao"],
  "TP. Bến Cát": ["Phường Hòa Lợi", "Phường Phú An", "Phường Tây Nam", "Phường Long Nguyên", "Phường Bến Cát", "Phường Chánh Phú Hòa", "Phường Thới Hòa"],
  "TP. Tân Uyên": ["Phường Tân Đông Hiệp", "Phường Vĩnh Tân", "Phường Bình Cơ", "Phường Tân Uyên", "Phường Tân Hiệp", "Phường Tân Khánh"],
  "Huyện Bắc Tân Uyên": ["Phường Vĩnh Tân", "Phường Bình Cơ", "Phường Tân Uyên", "Xã Thường Tân", "Xã Bắc Tân Uyên"],
  "Huyện Bàu Bàng": ["Phường Long Nguyên", "Phường Bến Cát", "Phường Chánh Phú Hòa", "Xã Trừ Văn Thố", "Xã Bàu Bàng"],
  "Huyện Dầu Tiếng": ["Phường Tây Nam", "Xã Long Hòa", "Xã Thanh An", "Xã Dầu Tiếng", "Xã Minh Thạnh"],
  "Huyện Phú Giáo": ["Xã Phú Giáo", "Xã Phước Hòa", "Xã Phước Thành", "Xã An Long"],
  "TP. Vũng Tàu": ["Phường Vũng Tàu", "Phường Tam Thắng", "Phường Rạch Dừa", "Phường Phước Thắng", "Xã Long Sơn"],
  "TP. Bà Rịa": ["Phường Long Hương", "Phường Bà Rịa", "Phường Tam Long"],
  "TP. Phú Mỹ": ["Phường Tân Hải", "Phường Tân Phước", "Phường Phú Mỹ", "Phường Tân Thành", "Xã Châu Pha"],
  "Huyện Long Đất": ["Xã Long Hải", "Xã Long Điền", "Xã Phước Hải", "Xã Đất Đỏ"],
  "Huyện Châu Đức": ["Xã Nghĩa Thành", "Xã Ngãi Giao", "Xã Kim Long", "Xã Châu Đức", "Xã Bình Giã", "Xã Xuân Sơn"],
  "Huyện Xuyên Mộc": ["Xã Hồ Tràm", "Xã Xuyên Mộc", "Xã Hòa Hội", "Xã Bàu Lâm", "Xã Hòa Hiệp", "Xã Bình Châu"],
  "Huyện Côn Đảo": ["Đặc khu Côn Đảo"],
};

function areaSearchText(value) {
  return String(value ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "")
    .toLowerCase().replace(/đ/g, "d").replace(/[^a-z0-9]+/g, " ").trim();
}

const districtsByWard = new Map();
const formerDistrictNames = Object.keys(hcmDistrictWards).map(areaSearchText).sort((a, b) => b.length - a.length);
for (const [district, wards] of Object.entries(hcmDistrictWards)) {
  for (const ward of wards) {
    const key = areaSearchText(ward);
    const districts = districtsByWard.get(key) || [];
    districts.push(district);
    districtsByWard.set(key, districts);
  }
}

export function buildWorkerAreaCatalog(provinces, wards) {
  const provincesById = new Map();
  const provinceOptions = new Map();
  for (const province of provinces) {
    const isHcm = /^(?:(?:thanh pho|tp) )?ho chi minh$/.test(areaSearchText(province.name));
    const id = isHcm ? "hcm" : String(province.provinceId);
    const name = isHcm ? "Thành phố Hồ Chí Minh" : province.name;
    const option = { id, name };
    provincesById.set(String(province.provinceId), option);
    provinceOptions.set(id, option);
  }
  const places = wards.map((ward) => {
    const city = provincesById.get(String(ward.provinceId));
    const district = ward.district_name || ward.districtName || ward.district?.name ||
      (typeof ward.district === "string" ? ward.district : "") ||
      (ward.name || "").split(/[,–—]/).map((part) => part.trim()).find((part) => /^(quận|huyện|thị xã|tx\.|q\.)\s/i.test(part));
    const formerDistricts = city?.id === "hcm" ? districtsByWard.get(areaSearchText(ward.name)) || [] : [];
    const districts = [...new Set([district, ...formerDistricts].filter(Boolean))];
    const searchText = areaSearchText(`${ward.name} ${ward.ward_id} ${districts.join(" ")} ${city?.name || ""}`);
    return { ward, provinceId: city?.id, province: city?.name, districts, searchText, searchWords: searchText.split(" ") };
  });
  return { provinces: [...provinceOptions.values()], places };
}

export function workerAreaSearchTerms(query) {
  const search = areaSearchText(query).replace(/\b(?:tp\s*)?hcm\b/g, "ho chi minh")
    .replace(/\b(?:q|quan)\s*(?=\d)/g, "quan ");
  const padded = ` ${search} `;
  const district = formerDistrictNames.find((name) => padded.includes(` ${name} `));
  const remaining = district ? padded.replace(` ${district} `, " ") : search;
  const terms = remaining.split(/\s+/).filter(Boolean);
  if (district) terms.unshift(district);
  return terms;
}

export function workerAreaMatches(place, terms) {
  return terms.every((term) => {
    if (term.includes(" ")) return place.districts.some((district) => areaSearchText(district) === term);
    if (/^\d+$/.test(term)) return place.searchWords.includes(term);
    return place.searchText.includes(term);
  });
}
