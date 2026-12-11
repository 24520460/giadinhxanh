async function provisionBusinessStaff(client, { user, profile, email, password, serviceIds, wardIds, existing }) {
  const { data, error: authError } = await client.auth.admin.createUser({
    ...(existing ? { id: existing.user.user_id } : {}),
    email,
    password,
    email_confirm: true,
    user_metadata: {
      full_name: user.full_name, phone_number: user.phone_number, role: "worker"
    }
  });
  const userId = data?.user?.id;
  if (authError || !userId) {
    if (["email_exists", "user_already_exists", "phone_exists"].includes(authError?.code)) {
      return { status: 409, error: "Email hoặc tài khoản đăng nhập của nhân viên đã tồn tại." };
    }
    if (authError?.code === "weak_password" || authError?.code === "validation_failed") {
      return { status: 400, error: "Email hoặc mật khẩu chưa hợp lệ. Hãy dùng mật khẩu mạnh hơn và thử lại." };
    }
    console.error("[business-staff] Auth creation failed", authError?.code || authError?.status || "no-user-id");
    return { status: 503, error: "Không tạo được tài khoản đăng nhập nhân viên. Vui lòng thử lại." };
  }
  if (existing) {
    if (userId !== existing.user.user_id) {
      const cleanup = await client.auth.admin.deleteUser(userId);
      if (cleanup.error) console.error("[business-staff] Auth cleanup failed", cleanup.error.code);
      return { status: 500, error: "Không thể ghép tài khoản đăng nhập với hồ sơ nhân viên hiện có." };
    }
    return { status: 200, user: existing.user, workerProfile: existing.profile };
  }

  let stage = "users";
  try {
    const { data: publicUser, error: userError } = await client.from("users")
      .upsert({ ...user, user_id: userId }, { onConflict: "user_id" })
      .select("user_id, full_name, phone_number, role, is_active").single();
    if (userError) throw userError;

    stage = "worker_profiles";
    const { data: workerProfile, error: profileError } = await client.from("worker_profiles")
      .insert({ ...profile, user_id: userId }).select().single();
    if (profileError) throw profileError;

    const staffId = workerProfile.worker_id;
    if (serviceIds.length) {
      stage = "worker_services";
      const { error } = await client.from("worker_services").insert(
        serviceIds.map((service_id) => ({ worker_id: staffId, service_id }))
      );
      if (error) throw error;
    }
    if (wardIds.length) {
      stage = "worker_areas";
      const { error } = await client.from("worker_areas").insert(
        wardIds.map((ward_id) => ({ worker_id: staffId, ward_id }))
      );
      if (error) throw error;
    }
    return { status: 201, user: publicUser, workerProfile };
  } catch (error) {
    // Deleting the application user cascades to its worker profile and assignments.
    const [appCleanup] = await Promise.allSettled([client.from("users").delete().eq("user_id", userId)]);
    const [authCleanup] = await Promise.allSettled([client.auth.admin.deleteUser(userId)]);
    for (const result of [appCleanup, authCleanup]) {
      if (result.status === "rejected" || result.value.error) {
        console.error("[business-staff] Provisioning cleanup failed", result.reason?.code || result.value?.error?.code);
      }
    }
    console.error("[business-staff] Provisioning failed", stage, error.code);
    if (error.code === "23505") return { status: 409, error: "Số điện thoại hoặc CCCD đã có trong hệ thống." };
    if (error.code === "23503") return { status: 400, error: "Dịch vụ hoặc khu vực đã chọn không còn hợp lệ." };
    const message = {
      users: "Không thể lưu thông tin tài khoản nhân viên.",
      worker_profiles: "Không thể lưu hồ sơ nhân viên.",
      worker_services: "Không thể lưu dịch vụ phân công cho nhân viên.",
      worker_areas: "Không thể lưu khu vực nhận việc của nhân viên."
    }[stage];
    return { status: 500, error: `${message} Vui lòng thử lại.` };
  }
}

module.exports = { provisionBusinessStaff };
