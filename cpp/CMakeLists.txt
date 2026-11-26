cmake_minimum_required(VERSION 3.20)
project(icelab VERSION 0.4.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

# ── options ────────────────────────────────────────────────────────────────
option(ICELAB_INSTALL "Install cmake targets and headers" ON)
option(ICELAB_EXAMPLES "Build the bundled examples" OFF)
option(ICELAB_FETCH_DEPS "Fetch missing C++ dependencies with FetchContent" ON)
option(ICELAB_TESTS "Build SDK smoke checks" OFF)

find_package(nlohmann_json CONFIG QUIET)
find_package(cpr CONFIG QUIET)

if(NOT nlohmann_json_FOUND OR NOT cpr_FOUND)
    if(NOT ICELAB_FETCH_DEPS)
        message(FATAL_ERROR "Missing nlohmann_json or cpr. Install them or enable ICELAB_FETCH_DEPS.")
    endif()

    # fetch only dependencies that are not already available from the system.
    include(FetchContent)

    if(NOT nlohmann_json_FOUND)
        # fetched json needs an export set when we install the sdk.
        set(JSON_Install ${ICELAB_INSTALL} CACHE BOOL "" FORCE)
        FetchContent_Declare(
            nlohmann_json
            GIT_REPOSITORY https://github.com/nlohmann/json.git
            GIT_TAG        v3.11.3
            GIT_SHALLOW    TRUE
        )
        FetchContent_MakeAvailable(nlohmann_json)
    endif()

    if(NOT cpr_FOUND)
        FetchContent_Declare(
            cpr
            GIT_REPOSITORY https://github.com/libcpr/cpr.git
            GIT_TAG        1.10.5
            GIT_SHALLOW    TRUE
        )

        # only build what we need from cpr
        set(CPR_BUILD_TESTS     OFF CACHE BOOL "" FORCE)
        set(CPR_BUILD_EXAMPLES  OFF CACHE BOOL "" FORCE)
        set(CPR_USE_SYSTEM_CURL ON  CACHE BOOL "" FORCE)
        FetchContent_MakeAvailable(cpr)
    endif()
endif()

# ── interface library ──────────────────────────────────────────────────────
# header-only: INTERFACE target, no compiled translation units
add_library(icelab INTERFACE)
add_library(icelab::icelab ALIAS icelab)

target_include_directories(icelab
    INTERFACE
        $<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>
        $<INSTALL_INTERFACE:include>
)

target_link_libraries(icelab
    INTERFACE
        nlohmann_json::nlohmann_json
        cpr::cpr
)

target_compile_features(icelab INTERFACE cxx_std_17)

if(ICELAB_TESTS)
    enable_testing()
    add_executable(icelab_smoke tests/smoke.cpp)
    target_link_libraries(icelab_smoke PRIVATE icelab::icelab)
    add_test(NAME icelab_smoke COMMAND icelab_smoke)
endif()

# ── optional examples ──────────────────────────────────────────────────────
if(ICELAB_EXAMPLES)
    add_subdirectory(examples)
endif()

# ── install rules ──────────────────────────────────────────────────────────
if(ICELAB_INSTALL)
    include(GNUInstallDirs)
    include(CMakePackageConfigHelpers)

    install(
        TARGETS icelab
        EXPORT  icelabTargets
    )

    install(
        DIRECTORY include/
        DESTINATION ${CMAKE_INSTALL_INCLUDEDIR}
    )

    install(
        EXPORT      icelabTargets
        FILE        icelabTargets.cmake
        NAMESPACE   icelab::
        DESTINATION ${CMAKE_INSTALL_LIBDIR}/cmake/icelab
    )

    write_basic_package_version_file(
        "${CMAKE_CURRENT_BINARY_DIR}/icelabConfigVersion.cmake"
        VERSION ${PROJECT_VERSION}
        COMPATIBILITY SameMajorVersion
    )

    configure_package_config_file(
        "${CMAKE_CURRENT_SOURCE_DIR}/cmake/icelabConfig.cmake.in"
        "${CMAKE_CURRENT_BINARY_DIR}/icelabConfig.cmake"
        INSTALL_DESTINATION ${CMAKE_INSTALL_LIBDIR}/cmake/icelab
    )

    install(
        FILES
            "${CMAKE_CURRENT_BINARY_DIR}/icelabConfig.cmake"
            "${CMAKE_CURRENT_BINARY_DIR}/icelabConfigVersion.cmake"
        DESTINATION ${CMAKE_INSTALL_LIBDIR}/cmake/icelab
    )
endif()
